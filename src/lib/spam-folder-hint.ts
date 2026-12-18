/**
 * メールを送ったあとの案内に添える一文（#721）。
 * 本番のメールは Gmail で迷惑メールに入ることがある（#364）ため、そちらも見てもらう。
 * デモ（ローカルD1）は外部へ送らずローカル受信箱に保存するので、空にする。
 */
import { publicLocalD1 } from '@/lib/d1/mode';

export const SPAM_FOLDER_HINT = '届かないときは、迷惑メールのフォルダもご確認ください。';

export const spamFolderHint = (): string => (publicLocalD1() ? '' : SPAM_FOLDER_HINT);

/** 職員が相手へメールを送ったあとの案内（#908）。相手に伝えてもらう形にする。 */
export const RECIPIENT_SPAM_FOLDER_HINT =
  '届かないときは、迷惑メールのフォルダも見てもらってください。';

export const recipientSpamFolderHint = (): string =>
  publicLocalD1() ? '' : RECIPIENT_SPAM_FOLDER_HINT;
