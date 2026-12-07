"""架空会場「ホール・ミナモ」の寸法と撮影地点の定義（唯一の定義元）。

座標: 会場図の割合 (x, y)。左上 0・右下 1、高砂が上（前の壁）、左が新郎側。
実寸: X = x * WIDTH_M、Y = y * DEPTH_M（y は前の壁からの距離）。
Blender でも Python 標準だけで読めるよう、依存は持たない。
"""

HALL_NAME = "ホール・ミナモ（架空）"
HALL_SHAPE = "wide"
WIDTH_M = 18.0  # 高砂のある長い辺（左右）
DEPTH_M = 12.0  # 前の壁から入口の壁まで
CEIL_EDGE_M = 4.2  # 壁際の下がり天井
CEIL_CENTER_M = 4.6  # 中央の折り上げ天井
COFFER = (3.0, 15.0, -2.5, -10.0)  # 折り上げの範囲（X0, X1, Yの前, Yの奥。Blender座標）
TABLE_HEIGHT_M = 0.75
TABLE_DIAMETER_M = 1.8
STAGE_HEIGHT_M = 0.3
STAGE = (5.5, 12.5, 3.0)  # 高砂ステージ: X0, X1, 前の壁からの奥行き(m)
TAKASAGO_X = 0.5
TAKASAGO_Y = 0.12  # 高砂テーブルの中心（前の壁から 1.44m）
TAKASAGO_TABLE = (2.6, 0.75)  # 幅, 奥行き(m)
PILLAR = (0.27, 0.57)  # 柱の中心（割合）
PILLAR_SIZE_M = 0.6
SCREEN = (15.2, 3.2, 1.5, 1.8)  # 前の壁: 中心X, 幅, 下端の高さ, 高さ(m)
ENTRANCE = (9.0, 2.0, 2.6)  # 奥の壁: 中心X, 幅, 高さ(m)
WINDOW = (1.6, 0.4, 3.0)  # 右の壁の窓: 幅, 下端の高さ, 高さ(m)
WINDOWS_Y = (-4.5, -7.5, -10.5)  # 窓の中心（Blender の Y）
CHANDELIERS_X = (6.0, 12.0)
CHANDELIER_Y = -6.25

# 既存テンプレート src/lib/seating/layout.ts の LAYOUT_TEMPLATES.wide「round8」と同じ並び（1卓〜8卓）
ROUND8_XS = (0.16, 0.38, 0.62, 0.84)
ROUND8_YS = (0.4, 0.74)
TABLES = [(x, y) for y in ROUND8_YS for x in ROUND8_XS]

VARIANTS = ("normal", "reception")
VARIANT_LABEL = {"normal": "通常照明", "reception": "披露宴照明（暗め＋スポット）"}
EXPOSURE = {"normal": -2.2, "reception": -1.2}
SAMPLES = {"normal": 48, "reception": 96}
PANO_WIDTH = 6144
MAP_PX_PER_M = 100

# 撮影地点。heading_deg は画像の中心が向く方位（会場図の上=0、時計回り）
SHOTS = [
    {"id": "entrance", "label": "入口", "x": 0.5, "y": 0.92, "height_m": 1.2, "heading_deg": 0},
    {"id": "center", "label": "中央", "x": 0.5, "y": 0.57, "height_m": 1.2, "heading_deg": 0},
    {"id": "takasago-front", "label": "高砂前", "x": 0.5, "y": 0.33, "height_m": 1.2, "heading_deg": 0},
    {"id": "takasago-view", "label": "高砂から客席", "x": 0.5, "y": 0.06, "height_m": 1.5, "heading_deg": 180},
    {"id": "rear-left", "label": "客席後方（左・新郎側）", "x": 0.16, "y": 0.9, "height_m": 1.2, "heading_deg": 30},
    {"id": "pillar", "label": "柱の後ろ", "x": 0.27, "y": 0.66, "height_m": 1.2, "heading_deg": 0},
]

# 3D再構成（splat）の学習用の多視点（build_venue.py の multiview）。位置は前の壁・左の壁からの実寸(m)
MULTIVIEW_XS_M = (1.5, 4.0, 6.5, 9.0, 11.5, 14.0, 16.5)
MULTIVIEW_YS_M = (2.2, 4.0, 6.5, 9.0, 11.0)
MULTIVIEW_RINGS = ((1.3, 0.0, 6, 0.0), (2.6, -30.0, 4, 45.0))  # (床からの高さ, 見下ろし角, 方向の数, 方位のずれ)
MULTIVIEW_HFOV_DEG = 80.0
MULTIVIEW_RES = (1200, 800)
MULTIVIEW_SAMPLES = 32
MULTIVIEW_INIT_POINTS = 150_000

BEACON_COLORS = [
    (1, 0, 0), (0, 1, 0), (0, 0, 1), (1, 1, 0),
    (1, 0, 1), (0, 1, 1), (1, 0.5, 0), (0.5, 0, 1),
    (1, 1, 1),
]


def in_coffer(X, Y):
    return COFFER[0] <= X <= COFFER[1] and COFFER[3] <= Y <= COFFER[2]


def yaw_offset_deg(heading_deg):
    """写真上の水平角 = 会場図での方位 + yaw_offset。画像の中心が heading を向くので -heading（-180〜180 に丸める）"""
    v = (-heading_deg + 180) % 360 - 180
    return 180.0 if v == -180 else float(v)
