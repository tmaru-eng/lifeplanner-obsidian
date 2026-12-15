# CLAUDE.md

このリポジトリで作業するときの案内（Claude Code / Codex 共通）。

## 何のプラグインか

Obsidian プラグイン LifePlanner。「ミッション → 目標 → 週の小目標 → 日次タスク → 週末の振り返り」を vault の Markdown を正本にして回す。Claude Code や LaunchAgent のスクリプトも同じ md を読み書きするので、md の形を変えるときは仕様（`docs/reference/specs/002-cycle-tab.md`）と外部の skill・スクリプトを同時に直す。

## 構成

```
src/main.ts                  プラグイン本体（4つのビューを登録、設定）
src/settings.ts              設定（storageDir：土台の md、cycleDir：サイクルの md）
src/ui/cycle_view.ts         画面（今日・今週・振り返り・目標）
src/ui/navigation.ts         1段のタブ
src/services/cycle_service.ts  vault の読み書き
src/services/cycle_logic.ts    純粋関数（数え方・週・持ち越しなど）。テストはここに書く
src/storage/path_resolver.ts   土台の md のパス
tests/unit/                  node:test のユニットテスト
```

## コマンド

```bash
npm run typecheck   # tsc（エラー0を保つ）
npm test            # tests/unit
npm run build       # build/main.js
```

## 決まりごと

- 開いただけではファイルを作らない。書き込んだときに作る。
- スマホ（iPhone が主）で横スクロールさせない（左右にはみ出す要素を作らない。目隠しは影で）。タブは折り返すか縮め、表は画面の幅に収める（2026-12-16 本人の希望）。画面は横幅を固定し、縦にだけスクロールさせる（styles.css 末尾）。
- 数（予定・完了）は本文のチェック行から数える。frontmatter の数は記録。
- 以前の画面（ダッシュボード・週間計画・Inbox・アクションプラン・イシュー・約束・演習・シートなど）は 2026-12-15 に外したが、本人の希望で 2026-12-16 に戻した（ナビの「その他」から開く）。2026-12-16 に本人の了承を得て、今日・今週・目標へまとめ、ナビは4つのタブだけ（NAV_VERSION 5。約束は今日タブで TODO のように、心に残った言葉は目標タブの「演習・記録」から。画面と md は残す）。使っている画面を消さない。作り直すときは、置き換え先を先に用意し、本人に一覧を見せてから外す。説明は `docs/legacy/`。
