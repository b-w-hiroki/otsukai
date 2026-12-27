# Focus v170 — リリース前の追加実験（マージ不可）
固定比較元: `a5354fde05d4bb3e2ccd454da60389a182b4f2f3` (master / v169)。旧v168候補は別の履歴として維持。
本体、原子的購入、アーカイブ競合対策、news.js の公開候補を一つのドラフトに統合。
**本番反映は検証合格後に承認済み（既存Blaze範囲内・追加契約なし）。** 現時点はNO-GO。 news.js の日付は暫定、公開直前に実際の日付へ変更し、公開後は記事 ID を変えない。

## 実行方法（隔離された demo プロジェクトのみ）
このフォルダは旧版との比較やローカル Emulator を必要とする実験。通常回帰 `tests/run-all.mjs` は、旧44本から廃止された「よく買う」・横スワイプ専用6本を退役保存し、新仕様の代替1本を追加した39本にまとめて・レシピの2本を加え、41本を対象とする。既存コードは tests/retired-v166/ に保持する。
Node.js 22、Java、Python 3、Playwright Chromium が必要。下記の作業は任意の新規隔離フォルダで実行し、本番の資格情報・Firebase設定は使わない。
```bash
# SOURCE: このドラフトのローカルチェックアウトの絶対パス
cp -a "$SOURCE/tests/experiments/shopping-focus/." .
mkdir base candidate
git -C "$SOURCE" archive a5354fde05d4bb3e2ccd454da60389a182b4f2f3 | tar -x -C base
git -C "$SOURCE" archive HEAD | tar -x -C candidate
npm install --ignore-scripts
npx playwright install chromium
python3 qa-adapter.py candidate qa
cp shopping-focus-test.mjs shopping-release-news-test.mjs shopping-release-news-sw-test.mjs qa/tests/regression/
node qa/tests/regression/shopping-focus-test.mjs
node qa/tests/regression/shopping-release-news-test.mjs
OTSUKAI_OLD="$PWD/base" node qa/tests/regression/shopping-release-news-sw-test.mjs
node archive-qa.cjs
npx firebase emulators:exec --project demo-otsukai-release-check --config firebase.release-qa.json --only auth,database 'node release-emulator-qa.cjs candidate'
(cd candidate/functions && npm install --ignore-scripts)
npx firebase emulators:exec --project demo-otsukai-release-check --config firebase.release-qa.json --only auth,database 'node admin-sdk-qa.cjs'
cp candidate/functions/shopping-command.js candidate/functions/shopping-callable.js qa-functions/
(cd qa-functions && npm install --ignore-scripts)
npx firebase emulators:exec --project demo-otsukai-release-check --config firebase.callable-qa.json --only auth,database,functions 'node callable-emulator-qa.cjs candidate'
```
テスト用サーバーはFirebase設定を架空のものに置き換える。Emulator は専用 demo namespace のデータを上書きするため実DEVや他のQAと共用しない。
トップレベルツール依存の版を package.json で指定。実験で使用した間接依存のロックは作業キットに保存済、ここでは同梱しない。

## 証跡と判定（2026-12-20 JST）
- 2端末＋実 Auth/RTDB＋ETag CAS のテストアダプタ: 12項目合格。担当競合・旧版書込み拒否・購入前障害／応答喪失・同一ID再送・取消を検査。
- Focus UI: 47項目合格（旧履歴表示・取消ボタン制約を追加）。ローカルスタブ。320/390/1280px。
- お知らせ: 19項目合格（旧履歴の明示案内を追加）。実際の一覧・詳細、未読、読む／あとで、320/390px。
- 旧SW v166→v168（本体＋お知らせ統合）: 15項目合格。503時旧版維持、明示更新、新記事、オフライン、端末データ保持。最終SWの版付きURL組み立て変更後にも再検査済み。
- archive/reopen の純粋関数、差分適用・構文・版付きURL整合確認: 合格。
- 通常回帰39本：初回35/39、未合格4本（add-sheet-fold / bughunt / update-modal / update）の修正後個別再試験PASS、history-closeの旧履歴・新規取消追加もPASS。最終統合差分の全39本一括再走は本番前に必要。旧SW/ニュース統合15項目は前回の候補に対する結果。
- 実Functions EmulatorはUNIX socket EPERM、Admin SDK直接試験は接続待ちで中断。生産Callable／SDKの実通信を確認できていない。CASは代替検査。全機能権限回帰・Node22・実機・通知・負荷費用・独立レビューも未完了。
- ユーザー承認済の仕様：旧完了履歴は保持し、取消対象外と明示。レシートがある新版の購入のみ取消を提供し、サーバーで真正性を確認する。旧履歴の書換え・推測補正は行わない。旧クライアントの処理途中や旧トリガーを停止・排出し監査してから切り替える。既存ルールを無条件に戻さない。

## 本番反映前の停止条件
1. 上記の未検証・失敗・移行方針を解決し、必須CIと独立レビューを完了。既存Blazeプラン内の従量課金の承認は取得済。追加契約・プラン変更をしない。
2. v170の具体的な切替順序は [デプロイルール](../../../docs/rules/deploy.md#v170-買い物モード切替特別手順順序厳守) に従う。**ルール公開・旧操作／旧イベント排出と監査が Functions デプロイより先**。旧購入中の部分更新や不明イベントが残る場合は停止。
3. 新 `awardPoints` は遅延した無印イベントを監査ログに残し、ポイントや週次進捗を変更しない。ゲートOFFへの切戻しでも旧方式は復活しない。旧関数の実行中インスタンスは切替前に排出する必要がある。
4. 以下の追加テストで新版イベントの再配信・遅延旧イベント・ゲートOFF時の不変性を検査する（実RTDB、実Functions SDKのハンドラー直接呼び出し。Functions Emulatorのイベント配送試験ではない）。
   ```bash
   npx firebase emulators:exec --project demo-otsukai-release-check --config firebase.release-qa.json --only auth,database 'node cutover-event-audit.cjs'
   ```
5. 実務運用の排出確認、バックアップ、公開日は未実施。全条件を満たすまでデプロイしない。

本ドラフトでは、本番FunctionsやDBルールは未変更。すべての出荷条件を満たしてから人がready/mergeし、承認済みの本番手順を実施する。

## 購入履歴の取消 QA（ローカル検証）
旧記録と現行購入を同じ履歴で比較する。旧記録には理由を表示し、取消ボタンを出さない。現行の行に印があっても、元の取引記録をサーバーが照合する。取引記録がなければ購入履歴を変更しない。

```bash
cp history-undo-test.mjs qa/tests/regression/
node qa/tests/regression/history-undo-test.mjs
```

320/390px の既存ブラウザハーネスとローカルスタブによる試験。Functions Emulator・物理端末の結果ではない。「よく買う」廃止済みの入口が出ず、保存データは保持されることを別途検査する。既存の回帰試験はこの差分では削除・無効化しない。

## 2026-12-24 v170 最新master統合候補（NO-GO継続）

#154/#155が配信されたv169と旧Focus候補を統合。4競合を解消、旧家族listener epochとshoppingScopeを両方失効させる。フッターは追加1ボタン。追加シートの「まとめて」で貼り付け／レシピに遷移し、途中の入力は確認なしに破棄しない。よく買う旧データは維持。新規買い物候補と本人の統計増分は同一更新。新ルールのopen/requestedBy/requestedAt条件に適合する架空入力で正例と不正状態の一括拒否を検査する。

Windows ChromeスタブでFocus UI、履歴取消、お知らせ、固定v169からv170へのSW更新一式とレシピ・貼り付けの回帰（320/390追加導線とキャンセル）、セッション境界6/6が合格。これは実機/本番の結果ではない。全41本・実Functions Emulator・最新独立レビュー・本番切替ドレイン・物理端末は別。現在の本番v169を維持、公開日未定。

## 2026-12-27 v174 再統合候補（NO-GO）

v172本番固定 1a9679835aa8b2e4829d7f668bfd254024eb98ed を基点に、旧v171候補を再統合。既存UIの未同期／確定空／切断の3対照、入口非表示、通常追加、旧購入履歴保持を維持する。旧v171の検証値は履歴であり、この候補の合格には使わない。v173は前進ロールバックの予備番号、候補はv174。公開日や通知を確定しない。新しいリリースQAの基準はv172（通常回帰43本）。実通知・実機・旧イベント排出・最新バックアップ・独立レビュー・本番切替の承認は別途必要。
旧候補の空一覧分岐だけをテスト時に注入する `sync-empty-fault-test.mjs` は、未同期・切断時の誤ガイドを再現する故障対照。正常候補の3条件は `tests/regression/focus-ui-stage-test.mjs`。既存v172のスクリーンショット15枚は本番UIの記録として維持し、新版の証跡ではない。

### v174の正式CI起動競合（2026-12-27）
固定59671c6のrelease-emulator QAはRTDB/Auth ETag比較の開始時だけ失敗。#auth-emailはDOMに存在するが初回ガイド未確定の時点のisVisible判定で導線を飛ばし、15秒timeout。残りの実Admin SDK・Callable・規則・43回帰・履歴・SW各stepは成功。製品コードは不変更。テストだけでwelcome/auth画面の確定→正規ログインボタン→入力可視を待つ。時間条件は緩めない。合成Auth遅延の故障対照2条件＋解消3条件を検証。実Emulator再検収前はNO-GO。
