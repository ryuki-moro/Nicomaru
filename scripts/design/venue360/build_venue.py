"""デモ用の架空会場「ホール・ミナモ」を Blender で組み立て、360度画像・会場図・検証用画像を書き出す。

使い方（リポジトリのルートで）:
  blender --background --factory-startup --python scripts/design/venue360/build_venue.py -- <mode> [options]

  mode:
    panoramas  正距円筒の360度画像（PNG）を out/ へ。--res 6144 --only entrance-normal など
    topview    真上からの正射影（天井を外す）を out/topview.png へ
    beacons    検証用: 卓・高砂の位置にだけ色付きの球を置いた360度画像と真上図を out/beacons/ へ
    multiview  3D再構成の学習用: 透視画像とカメラ（COLMAP テキスト形式）を out/colmap/ へ。--res 1200 --limit 12 --resume

形・寸法・撮影地点は venue_spec.py が唯一の定義。素材はすべて手続き型（画像テクスチャ不使用）。
"""
import math
import random
import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import venue_spec as S  # noqa: E402

argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
MODE = argv[0] if argv else "panoramas"


def opt(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default


OUT = Path(opt("--out", str(HERE / "out"))).resolve()  # Blender は相対パスをドライブの直下から解く
OUT.mkdir(parents=True, exist_ok=True)
W, D = S.WIDTH_M, S.DEPTH_M


def wpos(x, y, z=0.0):
    """会場図の割合座標 → Blender のワールド座標（前の壁 Y=0、奥へ -Y、右へ +X）"""
    return (x * W, -y * D, z)


# ---------------------------------------------------------------- 準備
bpy.ops.wm.read_factory_settings(use_empty=True)
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                break
        except TypeError:
            continue
    for d in prefs.devices:  # 選んだ種類の GPU だけを使う（CPU を混ぜると遅くなる）
        d.use = d.type == prefs.compute_device_type
    GPU = any(d.use and d.type != "CPU" for d in prefs.devices)
    print("render devices:", prefs.compute_device_type, [d.name for d in prefs.devices if d.use])
except Exception as e:  # GPU が無くても CPU で続ける
    print("GPU setup failed:", e)
    GPU = False
scene = bpy.context.scene


def reset_scene(exposure=0.0):
    """オブジェクト・素材を消して、描画設定を入れ直す"""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    for blocks in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras, bpy.data.curves):
        for b in list(blocks):
            blocks.remove(b)
    MATS.clear()
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU" if GPU else "CPU"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Base Contrast"
    scene.view_settings.exposure = exposure
    world = scene.world or bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.0


MATS = {}
reset_scene()


def collection(name):
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    return c


# ---------------------------------------------------------------- 素材


def principled(name, color, rough=0.5, metal=0.0, emit=None, emit_strength=0.0, sheen=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if sheen:
        b.inputs["Sheen Weight"].default_value = sheen
    if coat:
        b.inputs["Coat Weight"].default_value = coat
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    MATS[name] = m
    return m


def emission(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs["Color"].default_value = (*color, 1)
    e.inputs["Strength"].default_value = strength
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(e.outputs[0], o.inputs[0])
    MATS[name] = m
    return m


def noise_material(name, c1, c2, scale, rough=0.6, kind="noise", bump=0.0, detail=4.0):
    """2色を手続き型テクスチャで混ぜる素材（絨毯・大理石・木目）"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = rough
    tc = nt.nodes.new("ShaderNodeTexCoord")
    if kind == "wave":
        t = nt.nodes.new("ShaderNodeTexWave")
        t.inputs["Scale"].default_value = scale
        t.inputs["Distortion"].default_value = 6.0
        t.inputs["Detail"].default_value = detail
        fac = t.outputs["Fac"]
    elif kind == "carpet":
        # 菱形の地紋: Voronoi の距離を段階化し、細かいノイズで毛足を足す
        v = nt.nodes.new("ShaderNodeTexVoronoi")
        v.feature = "DISTANCE_TO_EDGE"
        v.inputs["Scale"].default_value = scale
        v.inputs["Randomness"].default_value = 0.0
        nt.links.new(tc.outputs["Object"], v.inputs["Vector"])
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.03
        ramp.color_ramp.elements[1].position = 0.045
        ramp.color_ramp.interpolation = "CONSTANT"
        nt.links.new(v.outputs["Distance"], ramp.inputs["Fac"])
        fac = ramp.outputs["Color"]
        t = v
    else:
        t = nt.nodes.new("ShaderNodeTexNoise")
        t.inputs["Scale"].default_value = scale
        t.inputs["Detail"].default_value = detail
        fac = t.outputs["Fac"]
    if kind != "carpet":
        nt.links.new(tc.outputs["Object"], t.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (*c1, 1)
    mix.inputs["B"].default_value = (*c2, 1)
    nt.links.new(fac, mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], b.inputs["Base Color"])
    if bump:
        n2 = nt.nodes.new("ShaderNodeTexNoise")
        n2.inputs["Scale"].default_value = 400.0
        nt.links.new(tc.outputs["Object"], n2.inputs["Vector"])
        bp = nt.nodes.new("ShaderNodeBump")
        bp.inputs["Strength"].default_value = bump
        nt.links.new(n2.outputs["Fac"], bp.inputs["Height"])
        nt.links.new(bp.outputs["Normal"], b.inputs["Normal"])
    MATS[name] = m
    return m


def screen_material(strength):
    """スクリーンの映像（文字は使わない抽象的なグラデーションと輪）"""
    m = bpy.data.materials.new("Screen")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    tc = nt.nodes.new("ShaderNodeTexCoord")
    grad = nt.nodes.new("ShaderNodeTexGradient")
    grad.gradient_type = "LINEAR"
    nt.links.new(tc.outputs["UV"], grad.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.95, 0.72, 0.78, 1)
    ramp.color_ramp.elements[1].color = (0.98, 0.9, 0.72, 1)
    nt.links.new(grad.outputs["Fac"], ramp.inputs["Fac"])
    rings = nt.nodes.new("ShaderNodeTexWave")
    rings.wave_type = "RINGS"
    rings.inputs["Scale"].default_value = 3.0
    nt.links.new(tc.outputs["UV"], rings.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "SCREEN"
    mix.inputs["Factor"].default_value = 0.25
    nt.links.new(ramp.outputs["Color"], mix.inputs["A"])
    nt.links.new(rings.outputs["Color"], mix.inputs["B"])
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs["Strength"].default_value = strength
    nt.links.new(mix.outputs["Result"], e.inputs["Color"])
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(e.outputs[0], o.inputs[0])
    MATS["Screen"] = m
    return m


def window_material(strength, dusk):
    """窓の外（庭）: 上は空、下は植え込みの緑。夕景では暗い青"""
    m = bpy.data.materials.new("WindowView")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["UV"], sep.inputs[0])
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 9.0
    nz.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["UV"], nz.inputs["Vector"])
    add = nt.nodes.new("ShaderNodeMath")
    add.operation = "ADD"
    nt.links.new(sep.outputs["Y"], add.inputs[0])
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = 0.25
    nt.links.new(nz.outputs["Fac"], mul.inputs[0])
    nt.links.new(mul.outputs[0], add.inputs[1])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    el = ramp.color_ramp.elements
    if dusk:
        el[0].color = (0.01, 0.015, 0.01, 1)
        el[1].color = (0.08, 0.1, 0.25, 1)
    else:
        el[0].color = (0.12, 0.25, 0.08, 1)
        el[1].color = (0.75, 0.88, 1.0, 1)
    el[0].position = 0.45
    el[1].position = 0.6
    nt.links.new(add.outputs[0], ramp.inputs["Fac"])
    e = nt.nodes.new("ShaderNodeEmission")
    e.inputs["Strength"].default_value = strength
    nt.links.new(ramp.outputs["Color"], e.inputs["Color"])
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(e.outputs[0], o.inputs[0])
    return m


# ---------------------------------------------------------------- 形の部品
def box(name, x0, x1, y0, y1, z0, z1, mat, coll, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    o = bpy.context.object
    o.name = name
    o.scale = (abs(x1 - x0), abs(y1 - y0), abs(z1 - z0))
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
    _place(o, mat, coll)
    return o


def cyl(name, x, y, z0, z1, r, mat, coll, verts=48, rot_z=0.0):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=z1 - z0, location=(x, y, (z0 + z1) / 2))
    o = bpy.context.object
    o.name = name
    o.rotation_euler[2] = rot_z
    bpy.ops.object.shade_smooth()
    _place(o, mat, coll)
    return o


def sphere(name, x, y, z, r, mat, coll, seg=16):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, radius=r, location=(x, y, z))
    o = bpy.context.object
    o.name = name
    bpy.ops.object.shade_smooth()
    _place(o, mat, coll)
    return o


def plane(name, x, y, z, sx, sy, mat, coll, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_plane_add(size=1, location=(x, y, z), rotation=rot)
    o = bpy.context.object
    o.name = name
    o.scale = (sx, sy, 1)
    bpy.ops.object.transform_apply(scale=True)
    _place(o, mat, coll)
    return o


def _place(o, mat, coll):
    if mat:
        o.data.materials.append(mat)
    for c in o.users_collection:
        c.objects.unlink(o)
    coll.objects.link(o)


def drape(name, x0, x1, y, z0, z1, mat, coll, axis="x", folds_per_m=6):
    """カーテン: 細い円柱を並べて襞にする"""
    n = max(2, int(abs(x1 - x0) * folds_per_m))
    r = abs(x1 - x0) / n / 1.6
    for i in range(n):
        t = x0 + (x1 - x0) * (i + 0.5) / n
        if axis == "x":
            cyl(f"{name}_{i}", t, y, z0, z1, r, mat, coll, verts=12)
        else:
            cyl(f"{name}_{i}", y, t, z0, z1, r, mat, coll, verts=12)


# ---------------------------------------------------------------- 会場
def build_venue(variant):
    global RNG
    RNG = random.Random(413)  # 装花の大きさ・色のばらつき（照明違いでも同じ形にする）
    reception = variant == "reception"
    c_room = collection("Room")
    c_ceil = collection("Ceiling")
    c_furn = collection("Furniture")
    c_light = collection("Lights")

    carpet = noise_material("Carpet", (0.36, 0.16, 0.15), (0.5, 0.34, 0.2), 5.0, rough=0.95, kind="carpet", bump=0.15)
    wall = principled("Wall", (0.82, 0.77, 0.68), rough=0.8)
    wainscot = noise_material("Wainscot", (0.36, 0.22, 0.13), (0.46, 0.3, 0.18), 6.0, rough=0.45, kind="wave")
    trim = principled("Trim", (0.93, 0.9, 0.84), rough=0.4)
    gold = principled("Gold", (0.85, 0.62, 0.3), rough=0.3, metal=1.0)
    ceiling = principled("Ceiling", (0.92, 0.9, 0.86), rough=0.9)
    marble = noise_material("Marble", (0.9, 0.88, 0.85), (0.66, 0.63, 0.6), 2.5, rough=0.2, detail=10.0)
    stage_wood = noise_material("StageWood", (0.3, 0.18, 0.1), (0.42, 0.27, 0.15), 4.0, rough=0.35, kind="wave")
    cloth = principled("TableCloth", (0.93, 0.92, 0.9), rough=0.85, sheen=0.4)
    chair_cover = principled("ChairCover", (0.94, 0.93, 0.9), rough=0.85, sheen=0.5)
    sash = principled("Sash", (0.72, 0.55, 0.35), rough=0.4, sheen=0.6)
    curtain = principled("Curtain", (0.85, 0.8, 0.7), rough=0.75, sheen=0.5)
    side_curtain = principled("SideCurtain", (0.42, 0.14, 0.17), rough=0.7, sheen=0.6)
    door = noise_material("DoorWood", (0.25, 0.14, 0.08), (0.36, 0.22, 0.12), 5.0, rough=0.35, kind="wave")
    plate = principled("Plate", (0.97, 0.97, 0.96), rough=0.15, coat=0.5)
    black = principled("ScreenFrame", (0.02, 0.02, 0.02), rough=0.4)
    leaf = principled("Leaf", (0.12, 0.3, 0.12), rough=0.6)
    petal = [
        principled("PetalPink", (0.9, 0.55, 0.62), rough=0.6, sheen=0.6),
        principled("PetalWhite", (0.95, 0.94, 0.9), rough=0.6, sheen=0.6),
        principled("PetalPeach", (0.95, 0.72, 0.55), rough=0.6, sheen=0.6),
    ]
    k = 1.0 if not reception else 0.12
    bulb = emission("Bulb", (1.0, 0.78, 0.5), 30.0 * k)
    crystal = principled("Crystal", (1.0, 0.95, 0.85), rough=0.05, emit=(1.0, 0.85, 0.6), emit_strength=3.0 * k)
    cove = emission("Cove", (1.0, 0.75, 0.5) if not reception else (1.0, 0.45, 0.55), 6.0 if not reception else 1.5)
    downlight = emission("Downlight", (1.0, 0.9, 0.75), 40.0 * (1.0 if not reception else 0.0))
    candle = emission("Candle", (1.0, 0.6, 0.25), 8.0 if not reception else 25.0)
    sconce = emission("Sconce", (1.0, 0.75, 0.45), 12.0 if not reception else 4.0)
    exit_sign = emission("ExitSign", (0.1, 0.9, 0.3), 4.0)
    screen = screen_material(3.0 if not reception else 6.0)
    view = window_material(5.0 if not reception else 0.4, dusk=reception)

    H = S.CEIL_EDGE_M
    HC = S.CEIL_CENTER_M
    t = 0.2
    # 床・壁
    plane("Floor", W / 2, -D / 2, 0, W, D, carpet, c_room)
    box("WallFront", -t, W + t, 0, t, 0, HC + 0.3, wall, c_room)
    box("WallBack", -t, W + t, -D - t, -D, 0, HC + 0.3, wall, c_room)
    box("WallLeft", -t, 0, -D, 0, 0, HC + 0.3, wall, c_room)
    box("WallRight", W, W + t, -D, 0, 0, HC + 0.3, wall, c_room)
    # 腰板・幅木・回り縁
    for nm, a in (("Front", ("x", 0)), ("Back", ("x", -D)), ("Left", ("y", 0)), ("Right", ("y", W))):
        if a[0] == "x":
            s = 1 if a[1] == 0 else -1
            y0, y1 = (a[1] - 0.03, a[1]) if s == 1 else (a[1], a[1] + 0.03)
            box(f"Wainscot{nm}", 0, W, y0, y1, 0, 1.0, wainscot, c_room)
            box(f"Rail{nm}", 0, W, min(y0, y1) - 0.02, max(y0, y1) + 0.0, 0.98, 1.05, trim, c_room)
            box(f"Crown{nm}", 0, W, min(y0, y1) - 0.05, max(y0, y1), H - 0.12, H, trim, c_room)
        else:
            s = 1 if a[1] == 0 else -1
            x0, x1 = (a[1], a[1] + 0.03) if s == 1 else (a[1] - 0.03, a[1])
            box(f"Wainscot{nm}", x0, x1, -D, 0, 0, 1.0, wainscot, c_room)
            box(f"Rail{nm}", min(x0, x1), max(x0, x1) + 0.02, -D, 0, 0.98, 1.05, trim, c_room)
            box(f"Crown{nm}", min(x0, x1), max(x0, x1) + 0.05, -D, 0, H - 0.12, H, trim, c_room)
    # 付け柱（壁の飾り柱）
    for i in range(1, 6):
        x = W * i / 6
        box(f"PilasterBack{i}", x - 0.2, x + 0.2, -D, -D + 0.08, 0, H, trim, c_room)
    for i in range(1, 4):
        y = -D * i / 4
        box(f"PilasterLeft{i}", 0, 0.08, y - 0.2, y + 0.2, 0, H, trim, c_room)
        box(f"PilasterRight{i}", W - 0.08, W, y - 0.2, y + 0.2, 0, H, trim, c_room)
    # 壁付けの照明（左壁）
    for i in range(4):
        y = -D * (i + 0.5) / 4
        cyl(f"SconceL{i}", 0.12, y, 2.3, 2.6, 0.09, sconce, c_light, verts=16)
        box(f"SconceBaseL{i}", 0.0, 0.06, y - 0.08, y + 0.08, 2.2, 2.7, gold, c_room)

    # 天井: 周囲の下がり天井（H）と中央の折り上げ（HC）、間接照明
    sx0, sx1, sy0, sy1 = S.COFFER  # 折り上げの範囲（m）
    plane("CeilingTop", W / 2, -D / 2, HC, W + 0.4, D + 0.4, ceiling, c_ceil, rot=(math.pi, 0, 0))
    box("SoffitFront", 0, W, sy0, 0, H, HC, ceiling, c_ceil)
    box("SoffitBack", 0, W, -D, sy1, H, HC, ceiling, c_ceil)
    box("SoffitLeft", 0, sx0, sy1, sy0, H, HC, ceiling, c_ceil)
    box("SoffitRight", sx1, W, sy1, sy0, H, HC, ceiling, c_ceil)
    box("CoveFront", sx0, sx1, sy0 - 0.02, sy0, H + 0.05, H + 0.12, cove, c_light)
    box("CoveBack", sx0, sx1, sy1, sy1 + 0.02, H + 0.05, H + 0.12, cove, c_light)
    box("CoveLeft", sx0, sx0 + 0.02, sy1, sy0, H + 0.05, H + 0.12, cove, c_light)
    box("CoveRight", sx1 - 0.02, sx1, sy1, sy0, H + 0.05, H + 0.12, cove, c_light)
    # ダウンライト（下がり天井に並べる）
    for x in [1.5 + 3 * i for i in range(6)]:
        for y in (-1.2, -D + 1.2):
            cyl(f"DL_{x}_{y}", x, y, H - 0.01, H, 0.09, downlight, c_light, verts=16)
    for y in [-3.0, -6.0, -9.0]:
        for x in (1.2, W - 1.2):
            cyl(f"DL_{x}_{y}", x, y, H - 0.01, H, 0.09, downlight, c_light, verts=16)

    # シャンデリア（中央の折り上げに2基）
    for ci, cx in enumerate(S.CHANDELIERS_X):
        cy = S.CHANDELIER_Y
        z = HC - 1.3
        cyl(f"ChainC{ci}", cx, cy, z + 0.3, HC, 0.015, gold, c_room, verts=8)
        bpy.ops.mesh.primitive_torus_add(major_radius=0.6, minor_radius=0.025, location=(cx, cy, z + 0.25))
        _place(bpy.context.object, gold, c_room)
        bpy.ops.mesh.primitive_torus_add(major_radius=0.35, minor_radius=0.02, location=(cx, cy, z))
        _place(bpy.context.object, gold, c_room)
        sphere(f"BulbC{ci}", cx, cy, z + 0.1, 0.12, bulb, c_light)
        for j in range(16):
            a = 2 * math.pi * j / 16
            for rr, zz, ln in ((0.6, z + 0.25, 0.35), (0.35, z, 0.25)):
                px, py = cx + rr * math.cos(a), cy + rr * math.sin(a)
                cyl(f"Drop{ci}_{j}_{rr}", px, py, zz - ln, zz, 0.012, crystal, c_room, verts=6)
                sphere(f"Prism{ci}_{j}_{rr}", px, py, zz - ln, 0.03, crystal, c_room, seg=8)
        if not reception:
            bpy.ops.object.light_add(type="POINT", location=(cx, cy, z))
            L = bpy.context.object
            L.data.energy = 900
            L.data.color = (1.0, 0.8, 0.6)
            L.data.shadow_soft_size = 0.4
            _place(L, None, c_light)

    # 天井の面光源（通常照明の主光源）
    if not reception:
        for x in (4.5, 9.0, 13.5):
            for y in (-3.5, -6.5, -9.5):
                bpy.ops.object.light_add(type="AREA", location=(x, y, HC - 0.02))
                L = bpy.context.object
                L.data.shape = "RECTANGLE"
                L.data.size, L.data.size_y = 2.5, 1.8
                L.data.energy = 420
                L.data.color = (1.0, 0.88, 0.74)
                _place(L, None, c_light)
        for x in (1.5, W - 1.5):
            for y in (-3.0, -6.0, -9.0):
                bpy.ops.object.light_add(type="AREA", location=(x, y, H - 0.02))
                L = bpy.context.object
                L.data.size = 1.0
                L.data.energy = 150
                L.data.color = (1.0, 0.88, 0.74)
                _place(L, None, c_light)
    else:
        # 披露宴照明: 全体は落とし、高砂と各卓へスポット
        tx, ty = wpos(S.TAKASAGO_X, S.TAKASAGO_Y)[:2]
        for i, sx in enumerate((tx - 2.5, tx + 2.5)):
            spot((sx, -6.5, HC - 0.1), (tx, ty, 1.1), 6000, 22, (1.0, 0.93, 0.82), c_light)
        spot((tx, -3.2, H - 0.05), (tx, ty, 1.0), 2000, 35, (1.0, 0.85, 0.7), c_light)
        for i, (x, y) in enumerate(S.TABLES):
            X, Y, _ = wpos(x, y)
            spot((X, Y + 0.4, HC - 0.05 if S.in_coffer(X, Y) else H - 0.05), (X, Y, 0.78), 700, 28, (1.0, 0.82, 0.62), c_light)
        # スクリーンを照らし返す弱い光・客席の足元の弱いフィル
        bpy.ops.object.light_add(type="AREA", location=(W / 2, -D / 2, HC - 0.05))
        L = bpy.context.object
        L.data.size, L.data.shape = 10.0, "SQUARE"
        L.data.energy = 40
        L.data.color = (0.75, 0.6, 0.9)
        _place(L, None, c_light)

    # 高砂: ステージ・テーブル・椅子・装花・背景のカーテン
    tx, ty = wpos(S.TAKASAGO_X, S.TAKASAGO_Y)[:2]
    sh = S.STAGE_HEIGHT_M
    sx0_, sx1_, sd = S.STAGE
    box("Stage", sx0_, sx1_, -sd, 0, 0, sh, stage_wood, c_furn)
    box("StageEdge", sx0_, sx1_, -sd - 0.02, -sd, sh - 0.04, sh, gold, c_furn)
    box("Step", tx - 1.2, tx + 1.2, -sd - 0.4, -sd, 0, sh / 2, stage_wood, c_furn)
    drape("Backdrop", sx0_ + 0.5, sx1_ - 0.5, -0.12, sh, H - 0.1, curtain, c_room, folds_per_m=7)
    box("Valance", sx0_ + 0.3, sx1_ - 0.3, -0.25, -0.05, H - 0.6, H - 0.1, side_curtain, c_room)
    tw, tdp = S.TAKASAGO_TABLE
    box("TakasagoTable", tx - tw / 2, tx + tw / 2, ty - tdp / 2, ty + tdp / 2, sh, sh + 0.75, cloth, c_furn, bevel=0.02)
    for side in (-1, 1):
        chair(f"TakasagoChair{side}", tx + side * 0.45, ty + tdp / 2 + 0.35, -math.pi / 2, sh, chair_cover, sash, c_furn, tall=True)
    # 正面の装花（テーブル前面に並べる）
    for i in range(int(tw / 0.11)):
        px = tx - tw / 2 + 0.06 + i * 0.11
        for row, zz in enumerate((sh + 0.7, sh + 0.55)):
            j = RNG.uniform(-0.03, 0.03)
            sphere(f"FrontFlower{i}_{row}", px + j, ty - tdp / 2 - 0.05 - abs(j), zz + j, RNG.uniform(0.05, 0.08), petal[RNG.randrange(3)], c_furn, seg=10)
        sphere(f"FrontLeaf{i}", px + 0.03, ty - tdp / 2 - 0.02, sh + 0.42, 0.05, leaf, c_furn, seg=8)
    # 卓
    for i, (x, y) in enumerate(S.TABLES):
        round_table(i, *wpos(x, y)[:2], cloth, chair_cover, sash, plate, candle, petal, leaf, gold, c_furn)
    # 柱
    px, py = wpos(*S.PILLAR)[:2]
    ps = S.PILLAR_SIZE_M / 2
    box("Pillar", px - ps, px + ps, py - ps, py + ps, 0, HC, marble, c_room)
    box("PillarBase", px - ps - 0.05, px + ps + 0.05, py - ps - 0.05, py + ps + 0.05, 0, 0.15, trim, c_room)
    box("PillarCap", px - ps - 0.05, px + ps + 0.05, py - ps - 0.05, py + ps + 0.05, H - 0.15, H, trim, c_room)
    # スクリーン（前の壁の右寄り）
    scx, scw, scz0, sch = S.SCREEN
    box("ScreenFrame", scx - scw / 2 - 0.08, scx + scw / 2 + 0.08, -0.08, 0, scz0 - 0.08, scz0 + sch + 0.08, black, c_furn)
    plane("ScreenImage", scx, -0.085, scz0 + sch / 2, scw, sch, screen, c_furn, rot=(math.pi / 2, 0, 0))
    # 入口（奥の壁の中央の両開き扉）と非常口の表示
    ex, ew, eh = S.ENTRANCE
    box("DoorFrame", ex - ew / 2 - 0.15, ex + ew / 2 + 0.15, -D + 0.0, -D + 0.1, 0, eh + 0.15, trim, c_room)
    for side in (-1, 1):
        x0 = ex if side > 0 else ex - ew / 2
        box(f"Door{side}", x0 + 0.01, x0 + ew / 2 - 0.01, -D + 0.1, -D + 0.14, 0, eh, door, c_room, bevel=0.01)
        box(f"Handle{side}", ex + side * 0.12 - 0.02, ex + side * 0.12 + 0.02, -D + 0.14, -D + 0.18, 0.8, 1.3, gold, c_room)
    box("ExitSign", ex - 0.3, ex + 0.3, -D + 0.0, -D + 0.12, eh + 0.3, eh + 0.5, exit_sign, c_room)
    # 窓（右の壁、庭に面する）とカーテン
    for i, wy in enumerate(S.WINDOWS_Y):
        ww, wz0, whh = S.WINDOW
        plane(f"WindowView{i}", W - 0.03, wy, wz0 + whh / 2, ww, whh, view, c_room, rot=(math.pi / 2, 0, math.pi / 2))
        # 窓枠は上下左右の4本（映像面の手前を開けておく）
        y0, y1, z0w, z1w = wy - ww / 2, wy + ww / 2, wz0, wz0 + whh
        box(f"WindowFrameL{i}", W - 0.08, W - 0.01, y0 - 0.06, y0, z0w - 0.06, z1w + 0.06, trim, c_room)
        box(f"WindowFrameR{i}", W - 0.08, W - 0.01, y1, y1 + 0.06, z0w - 0.06, z1w + 0.06, trim, c_room)
        box(f"WindowFrameB{i}", W - 0.08, W - 0.01, y0, y1, z0w - 0.06, z0w, trim, c_room)
        box(f"WindowFrameT{i}", W - 0.08, W - 0.01, y0, y1, z1w, z1w + 0.06, trim, c_room)
        for m in range(1, 3):
            box(f"Mullion{i}_{m}", W - 0.07, W - 0.04, wy - ww / 2 + ww * m / 3 - 0.02, wy - ww / 2 + ww * m / 3 + 0.02, wz0, wz0 + whh, trim, c_room)
        box(f"Transom{i}", W - 0.07, W - 0.04, wy - ww / 2, wy + ww / 2, wz0 + whh * 0.72, wz0 + whh * 0.72 + 0.04, trim, c_room)
        for side in (-1, 1):
            a = wy + side * (ww / 2 + 0.05)
            b = wy + side * (ww / 2 + 0.55)
            drape(f"WinCurtain{i}{side}", min(a, b), max(a, b), W - 0.15, 0.02, H - 0.15, side_curtain, c_room, axis="y", folds_per_m=8)
    if not reception:
        # 窓から入る昼の光
        for wy in S.WINDOWS_Y:
            bpy.ops.object.light_add(type="AREA", location=(W - 0.1, wy, S.WINDOW[1] + S.WINDOW[2] / 2), rotation=(0, -math.pi / 2, 0))
            L = bpy.context.object
            L.data.shape = "RECTANGLE"
            L.data.size, L.data.size_y = S.WINDOW[2], S.WINDOW[0]
            L.data.energy = 250
            L.data.color = (0.85, 0.92, 1.0)
            _place(L, None, c_light)
    return c_ceil


def spot(loc, target, energy, size_deg, color, coll):
    bpy.ops.object.light_add(type="SPOT", location=loc)
    L = bpy.context.object
    L.data.energy = energy
    L.data.spot_size = math.radians(size_deg)
    L.data.spot_blend = 0.35
    L.data.shadow_soft_size = 0.05
    L.data.color = color
    d = [target[i] - loc[i] for i in range(3)]
    L.rotation_euler = _look_euler(d)
    _place(L, None, coll)
    return L


def _look_euler(d):
    from mathutils import Vector

    return Vector(d).to_track_quat("-Z", "Y").to_euler()


def chair(name, x, y, face, z0, cover, sash_mat, coll, tall=False):
    """face: 椅子の正面（座る人が向く方向）の角度（ワールドの +X から反時計回り）"""
    cx, cy = math.cos(face), math.sin(face)
    seat = 0.46
    back_h = 1.15 if tall else 0.95
    obs = []
    obs.append(box(f"{name}_seat", -seat / 2, seat / 2, -seat / 2, seat / 2, 0, 0.47, cover, coll, bevel=0.03))
    obs.append(box(f"{name}_back", -seat / 2, seat / 2, -seat / 2 - 0.0, -seat / 2 + 0.07, 0.47, back_h, cover, coll, bevel=0.03))
    obs.append(box(f"{name}_sash", -seat / 2 - 0.005, seat / 2 + 0.005, -seat / 2 - 0.01, -seat / 2 + 0.08, 0.62, 0.7, sash_mat, coll))
    rot = face - math.pi / 2  # ローカルの +Y（背もたれと逆）を face へ
    for o in obs:
        # 部品の中心を形に焼き込み、原点（椅子の足元の中心）のまわりで回して置く
        bpy.context.view_layer.objects.active = o
        for other in bpy.context.selected_objects:
            other.select_set(False)
        o.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
        o.rotation_euler[2] = rot
        o.location = (x, y, z0)
    return obs


def round_table(i, X, Y, cloth, cover, sash_mat, plate_mat, candle, petal, leaf, gold, coll):
    r = S.TABLE_DIAMETER_M / 2
    cyl(f"T{i}_cloth", X, Y, 0, 0.75, r, cloth, coll, verts=64)
    for s in range(8):
        a = 2 * math.pi * (s + 0.5) / 8
        cx, cy = X + 1.2 * math.cos(a), Y + 1.2 * math.sin(a)
        chair(f"T{i}_chair{s}", cx, cy, a + math.pi, 0, cover, sash_mat, coll)
        px, py = X + (r - 0.22) * math.cos(a), Y + (r - 0.22) * math.sin(a)
        cyl(f"T{i}_plate{s}", px, py, 0.75, 0.765, 0.14, plate_mat, coll, verts=24)
        cyl(f"T{i}_napkin{s}", px, py, 0.765, 0.8, 0.05, cover, coll, verts=8)
    # 装花（低いドーム）とキャンドル
    cyl(f"T{i}_vase", X, Y, 0.75, 0.85, 0.16, gold, coll, verts=24)
    n = 0
    for ring, (rr, zz) in enumerate(((0.0, 1.0), (0.1, 0.97), (0.18, 0.92), (0.24, 0.87))):
        cnt = 1 if rr == 0 else int(2 * math.pi * rr / 0.09)
        for j in range(cnt):
            a = 2 * math.pi * j / max(cnt, 1) + ring * 0.3
            sphere(f"T{i}_f{n}", X + rr * math.cos(a), Y + rr * math.sin(a), zz + RNG.uniform(-0.02, 0.02), RNG.uniform(0.05, 0.07), petal[RNG.randrange(3)], coll, seg=10)
            n += 1
    for j in range(6):
        a = 2 * math.pi * j / 6 + 0.2
        sphere(f"T{i}_leaf{j}", X + 0.3 * math.cos(a), Y + 0.3 * math.sin(a), 0.82, 0.05, leaf, coll, seg=8)
    for j in range(3):
        a = 2 * math.pi * j / 3 + 0.5
        cyl(f"T{i}_candle{j}", X + 0.42 * math.cos(a), Y + 0.42 * math.sin(a), 0.75, 0.85, 0.03, candle, coll, verts=12)


# ---------------------------------------------------------------- カメラ
def pano_camera(px, py, h, heading_deg):
    """heading_deg: 画像の中心が向く方位（会場図の上=0、時計回り）"""
    cam_data = bpy.data.cameras.new("Pano")
    cam_data.type = "PANO"
    cam_data.panorama_type = "EQUIRECTANGULAR"
    cam = bpy.data.objects.new("Pano", cam_data)
    scene.collection.objects.link(cam)
    X, Y, _ = wpos(px, py)
    cam.location = (X, Y, h)
    # 回転 (90°,0,θ) で、θ=0 のときワールド +Y（会場図の上）を向く。時計回りの方位 h → θ = -h
    cam.rotation_euler = (math.pi / 2, 0, -math.radians(heading_deg))
    scene.camera = cam
    return cam


def render(path, res, samples):
    scene.render.resolution_x = res
    scene.render.resolution_y = res // 2
    scene.render.resolution_percentage = 100
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------- 多視点（3D再構成の学習用）
def multiview_poses():
    """会場全体を覆う透視カメラの並び [(X, Y, Z, heading_deg, pitch_deg)]（Blender 座標）。

    床の格子（卓・柱・高砂テーブルの上は避ける）× 2つの高さ。
    低い段は目の高さで水平に6方向、高い段は 30度見下ろして4方向（低い段と45度ずらす）。
    """
    obstacles = [(x * W, y * D, 1.25) for x, y in S.TABLES]
    obstacles += [(S.PILLAR[0] * W, S.PILLAR[1] * D, 0.8), (S.TAKASAGO_X * W, S.TAKASAGO_Y * D, 1.7)]
    poses = []
    for ym in S.MULTIVIEW_YS_M:
        for xm in S.MULTIVIEW_XS_M:
            if any(math.hypot(xm - ox, ym - oy) < r for ox, oy, r in obstacles):
                continue
            floor = S.STAGE_HEIGHT_M if S.STAGE[0] <= xm <= S.STAGE[1] and ym <= S.STAGE[2] else 0.0
            for h, pitch, n, off in S.MULTIVIEW_RINGS:
                for k in range(n):
                    poses.append((xm, -ym, floor + h, off + 360.0 * k / n, pitch))
    return poses


def mat_color(mat):
    """初期点の色: 素材の基本色（色の帯があれば平均、発光ならその色）。線形 RGB を sRGB 0-255 に"""
    rgb = (0.5, 0.5, 0.5)
    if mat and mat.use_nodes:
        nodes = mat.node_tree.nodes
        ramp = next((n for n in nodes if n.type == "VALTORGB"), None)
        bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
        emit = next((n for n in nodes if n.type == "EMISSION"), None)
        if bsdf and bsdf.inputs["Base Color"].is_linked and ramp:
            els = ramp.color_ramp.elements
            rgb = tuple(sum(e.color[i] for e in els) / len(els) for i in range(3))
        elif bsdf:
            rgb = tuple(bsdf.inputs["Base Color"].default_value[:3])
        elif emit:
            rgb = tuple(emit.inputs["Color"].default_value[:3])

    def srgb(c):
        c = min(max(c, 0.0), 1.0)
        return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055

    return tuple(int(round(srgb(c) * 255)) for c in rgb)


def surface_points(n_total, seed=439):
    """全メッシュの表面から面積に比例して点を取る（学習の初期点）。[(X, Y, Z, r, g, b)]"""
    rng = random.Random(seed)
    deps = bpy.context.evaluated_depsgraph_get()
    tris = []  # (面積, a, b, c, 色)
    for o in bpy.data.objects:
        if o.type != "MESH" or o.hide_render:
            continue
        ev = o.evaluated_get(deps)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        mw = ev.matrix_world
        cols = [mat_color(s.material) for s in ev.material_slots] or [mat_color(None)]
        vs = [mw @ v.co for v in me.vertices]
        for t in me.loop_triangles:
            a, b, c = (vs[i] for i in t.vertices)
            area = (b - a).cross(c - a).length / 2
            if area > 0:
                tris.append((area, a, b, c, cols[min(t.material_index, len(cols) - 1)]))
        ev.to_mesh_clear()
    total = sum(t[0] for t in tris)
    pts = []
    for area, a, b, c, col in tris:
        k = n_total * area / total
        k = int(k) + (1 if rng.random() < k - int(k) else 0)
        for _ in range(k):
            u, v = rng.random(), rng.random()
            if u + v > 1:
                u, v = 1 - u, 1 - v
            p = a + (b - a) * u + (c - a) * v
            pts.append((p.x, p.y, p.z, *col))
    return pts


def write_colmap(sparse, cams, width, height, fx, points):
    """COLMAP テキスト形式。軸: Blender のカメラ（x右・y上・-z前）→ COLMAP（x右・y下・z前）は y と z を反転。

    ワールド座標は Blender のまま（X右・Y前の壁へ+・Z上、単位 m）。images.txt は world→camera の回転（四元数 w x y z）と並進。
    """
    from mathutils import Matrix

    flip = Matrix(((1, 0, 0), (0, -1, 0), (0, 0, -1)))
    sparse.mkdir(parents=True, exist_ok=True)
    (sparse / "cameras.txt").write_text(
        "# CAMERA_ID, MODEL, WIDTH, HEIGHT, PARAMS[]\n"
        f"1 PINHOLE {width} {height} {fx:.6f} {fx:.6f} {width / 2:.6f} {height / 2:.6f}\n"
    )
    lines = ["# IMAGE_ID, QW, QX, QY, QZ, TX, TY, TZ, CAMERA_ID, NAME", "# POINTS2D は空"]
    for i, (name, mw) in enumerate(cams, start=1):
        r_c2w = mw.to_3x3().normalized()
        r_w2c = flip @ r_c2w.transposed()
        t = -(r_w2c @ mw.translation)
        q = r_w2c.to_quaternion()
        lines.append(f"{i} {q.w:.9f} {q.x:.9f} {q.y:.9f} {q.z:.9f} {t.x:.6f} {t.y:.6f} {t.z:.6f} 1 {name}")
        lines.append("")
    (sparse / "images.txt").write_text("\n".join(lines) + "\n")
    with open(sparse / "points3D.txt", "w") as f:
        f.write("# POINT3D_ID, X, Y, Z, R, G, B, ERROR, TRACK[]\n")
        for i, (x, y, z, r, g, b) in enumerate(points, start=1):
            f.write(f"{i} {x:.4f} {y:.4f} {z:.4f} {r} {g} {b} 0\n")


# ---------------------------------------------------------------- 実行
if MODE == "panoramas":
    res = int(opt("--res", str(S.PANO_WIDTH)))
    only = opt("--only")
    for variant in S.VARIANTS:
        shots = [p for p in S.SHOTS if not only or f"{p['id']}-{variant}" in only.split(",")]
        if not shots:
            continue
        reset_scene(S.EXPOSURE[variant])
        build_venue(variant)
        for p in shots:
            pano_camera(p["x"], p["y"], p["height_m"], p["heading_deg"])
            render(OUT / f"{p['id']}-{variant}.png", res, S.SAMPLES[variant] if res >= 4096 else 64)

elif MODE == "topview":
    reset_scene(S.EXPOSURE["normal"])
    c_ceil = build_venue("normal")
    for o in c_ceil.objects:
        o.hide_render = True
    for o in bpy.data.objects:  # シャンデリアと天井付きの照明器具も上からの図では外す
        if o.name.startswith(("Chain", "Torus", "BulbC", "Drop", "Prism", "Cove", "DL_")):
            o.hide_render = True
    # 天井を外した分の上からの光
    bpy.ops.object.light_add(type="SUN", location=(W / 2, -D / 2, 20))
    bpy.context.object.data.energy = 2.5
    cam_data = bpy.data.cameras.new("Top")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = W
    cam = bpy.data.objects.new("Top", cam_data)
    scene.collection.objects.link(cam)
    cam.location = (W / 2, -D / 2, 30)
    scene.camera = cam
    scene.render.resolution_x = S.MAP_PX_PER_M * int(W)
    scene.render.resolution_y = S.MAP_PX_PER_M * int(D)
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.filepath = str(OUT / "topview.png")
    bpy.ops.render.render(write_still=True)

elif MODE == "beacons":
    # 卓（高さ 0.75m）と高砂の中心に、色の違う発光球だけを置く。周りは真っ黒
    bdir = OUT / "beacons"
    bdir.mkdir(exist_ok=True)
    coll = collection("Beacons")
    for i, (x, y) in enumerate(S.TABLES):
        X, Y, _ = wpos(x, y)
        sphere(f"B{i}", X, Y, S.TABLE_HEIGHT_M, 0.08, emission(f"B{i}", S.BEACON_COLORS[i], 1.0), coll)
    X, Y, _ = wpos(S.TAKASAGO_X, S.TAKASAGO_Y)
    sphere("BT", X, Y, S.TABLE_HEIGHT_M, 0.08, emission("BT", S.BEACON_COLORS[8], 1.0), coll)
    scene.view_settings.view_transform = "Standard"
    scene.cycles.use_denoising = False
    for p in S.SHOTS:
        pano_camera(p["x"], p["y"], p["height_m"], p["heading_deg"])
        scene.render.resolution_x, scene.render.resolution_y = 4096, 2048
        scene.cycles.samples = 16
        scene.render.filepath = str(bdir / f"{p['id']}.png")
        bpy.ops.render.render(write_still=True)
    cam_data = bpy.data.cameras.new("Top")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = W
    cam = bpy.data.objects.new("Top", cam_data)
    scene.collection.objects.link(cam)
    cam.location = (W / 2, -D / 2, 30)
    scene.camera = cam
    scene.render.resolution_x = S.MAP_PX_PER_M * int(W)
    scene.render.resolution_y = S.MAP_PX_PER_M * int(D)
    scene.cycles.samples = 16
    scene.render.filepath = str(bdir / "topview.png")
    bpy.ops.render.render(write_still=True)
elif MODE == "multiview":
    # 3D再構成（splat）の学習用: 透視画像を out/colmap/images/ へ、カメラを out/colmap/sparse/0/ へ（COLMAP テキスト形式）
    width = int(opt("--res", str(S.MULTIVIEW_RES[0])))
    height = width * S.MULTIVIEW_RES[1] // S.MULTIVIEW_RES[0]
    limit = int(opt("--limit", "0"))
    samples = int(opt("--samples", str(S.MULTIVIEW_SAMPLES)))
    variant = opt("--variant", "normal")
    root = OUT / "colmap"
    (root / "images").mkdir(parents=True, exist_ok=True)
    # --resume は撮影条件が前回と同じときだけ（違う条件の画像を使い回すとカメラと合わなくなる）
    import json

    cond = {"res": [width, height], "limit": limit, "samples": samples, "variant": variant,
            "rings": S.MULTIVIEW_RINGS, "xs": S.MULTIVIEW_XS_M, "ys": S.MULTIVIEW_YS_M, "hfov": S.MULTIVIEW_HFOV_DEG}
    cond = json.loads(json.dumps(cond))
    cond_path = root / "multiview.json"
    if "--resume" in argv and cond_path.exists() and json.loads(cond_path.read_text()) != cond:
        raise SystemExit(f"--resume: 撮影条件が前回と違う（{cond_path}）。別の --out にするか images/ を消す")
    cond_path.write_text(json.dumps(cond))
    reset_scene(S.EXPOSURE[variant])
    build_venue(variant)
    poses = multiview_poses()
    if limit:
        poses = poses[:: max(1, len(poses) // limit)][:limit]
    print(f"multiview: {len(poses)} views, {width}x{height}")
    cam_data = bpy.data.cameras.new("MV")
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.angle = math.radians(S.MULTIVIEW_HFOV_DEG)
    cam = bpy.data.objects.new("MV", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    fx = (width / 2) / math.tan(cam_data.angle / 2)
    cams = []
    for i, (X, Y, Z, heading, pitch) in enumerate(poses):
        cam.location = (X, Y, Z)
        cam.rotation_euler = (math.pi / 2 + math.radians(pitch), 0, -math.radians(heading))
        bpy.context.view_layer.update()
        name = f"mv_{i:03d}.png"
        cams.append((name, cam.matrix_world.copy()))
        path = root / "images" / name
        if path.exists() and "--resume" in argv:
            continue
        scene.render.resolution_x, scene.render.resolution_y = width, height
        scene.render.resolution_percentage = 100
        scene.cycles.samples = samples
        scene.cycles.use_denoising = True
        scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
    pts = surface_points(int(opt("--points", str(S.MULTIVIEW_INIT_POINTS))))
    write_colmap(root / "sparse" / "0", cams, width, height, fx, pts)
    print(f"multiview: wrote {len(cams)} cameras, {len(pts)} init points to {root}")

else:
    raise SystemExit(f"unknown mode: {MODE}")
