# LifePlanner (Obsidian Plugin)

「ミッション → 目標 → 週の小目標 → 日次タスク → 週末の振り返り」を、vault の Markdown を正本にして回す Obsidian プラグインです。
Claude Code も同じ md を読み書きします（朝の登録・夜のリスケ・週次の1on1）。

## 画面

タブは4つ。使う頻度の順に並んでいます。

- **今日**：その日のタスクの追加・チェック・「明日へ」。週の帯から日を選べる
- **今週**：今週の小目標と、日ごとの消化
- **振り返り**：週ごとの振り返りとフィードバック
- **目標**：上にミッション・価値観・Have/Do/Be（折りたたみ、「編集」で md を開く）、下に目標ボード（候補/進行中/保留/完了/見送り）

## URL で開く（iPhone のウィジェット用）

`obsidian://lifeplanner?vault=<vault 名>&view=today`（`week` / `review` / `goals` も可）で、そのタブを開く。
`vault=` を省くと最後に開いた vault で開くので、vault が複数あると「認識できない URI」になることがある。必ず付ける。
iPhone では、ショートカット App で「URL を開く」にこの URL を入れたショートカットを作り、ホーム画面にショートカットのウィジェットを置く。
プラグインを更新した直後は、Obsidian アプリを一度終了してから開き直す（新しい main.js を読み込むため）。

## 設定

- 土台の保存先：ミッション・価値観・Have/Do/Be の md があるフォルダ
- サイクルの保存先：目標・日次・振り返りの md があるフォルダ

データの形と今後の移行は `docs/reference/specs/002-cycle-tab.md` と、データ設計 v2（ハブの `tasks/2026-12-15-life-cycle/data-model-v2.md`）を参照。

## 開発

```bash
npm install
npm run typecheck
npm test
npm run build
```

以前の画面（ダッシュボード・週間計画・Inbox・アクションプラン・イシュー・約束・演習・シートなど）は、ナビの「その他」から開けます（2026-12-15 に一度外し、2026-12-16 に戻しました）。説明は `docs/legacy/`。
