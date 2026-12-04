/**
 * APIエラーのサマリ表示（4-3 エラー表示規約）。
 *   入力検証エラーは該当項目の直下に、APIエラーはフォーム上部にサマリとして表示する。
 *
 * announce=false は、表示と同時に要約へフォーカスを移して知らせる画面用。
 *   role="alert" の読み上げとフォーカスでの読み上げが重ならないよう、alert を付けない（#367）。
 *   指定しない画面は今までどおり role="alert" で知らせる。
 */
export function ErrorSummary({
  message,
  announce = true,
}: {
  message: string | null;
  announce?: boolean;
}) {
  if (!message) return null;
  return (
    <div role={announce ? 'alert' : undefined} className="banner-error mb-3">
      <span>{message}</span>
    </div>
  );
}

/** 項目直下のエラー文言。 */
export function FieldError({ message, id }: { message?: string; id?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error">
      {message}
    </p>
  );
}
