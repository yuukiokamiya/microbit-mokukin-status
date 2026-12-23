# もくきんのけん ようすモニター

RZ/V2H で動く会話ロボット「もくきんのけん」のようすを、目の役をしている micro:bit V2 が Bluetooth Low Energy（BLE）で
スマホに送り、Bluefy ブラウザで開いた `index.html` に表示します。

- 画面（GitHub Pages）: https://yuukiokamiya.github.io/microbit-mokukin-status/
- 表示するもの: けんくんの目（micro:bit の 5×5 LED と同じ動き）、いまのようす（お話し中・人を見ています・待っています・おやすみ中）、人がいるか（人数）、距離、
  表情（AI の推定）、だれか（顔の記憶の名前）、RZ/V2H のチップ温度、micro:bit の温度、
  処理の速さ（カメラ画像の取得から DRP-AI の推論までの内訳）
- スマホからできること: 声を変える（声の種類・話す速さ・感情の強さ、試しに話す）

| ファイル | 内容 |
|---|---|
| `main.ts` | micro:bit 用 MakeCode プログラム（5×5 LED の目 ＋ BLE UART への転送） |
| `pxt.json` | MakeCode のプロジェクト設定（拡張機能 bluetooth、No Pairing 設定ずみ） |
| `index.html` | iPhone / iPad（Bluefy）用の表示画面。1 ファイルで動き、外部ライブラリは使いません |

## 1. micro:bit 側の準備

1. https://makecode.microbit.org/ →「読み込む」→「URL から読み込む」に
   `https://github.com/yuukiokamiya/microbit-mokukin-status` を入れる
2. ダウンロードして micro:bit **V2** に書き込む
3. micro:bit を USB で RZ/V2H のボードにつなぐ（ボードからの命令は USB シリアル 115200 bps）

## 2. スマホでの使い方

1. **Bluefy – Web BLE Browser** で上の URL を開く（設定アプリではペアリングしない）
2. 「つなぐ」→「BBC micro:bit [....]」を選ぶ
3. 1 秒ごとに表示が変わります。切れたら自動でつなぎ直します

micro:bit がなくても「デモ」ボタンで画面の動きを確認できます（PC の Chrome でも開けます）。

## 3. 通信の中身

ボード → micro:bit（USB シリアル、1 行ずつ）

| 行 | 意味 |
|---|---|
| `L x y` | 見る方向（-100..100） |
| `M 表情 [ms]` | 目の表情（idle listen think speak happy surprise sleep） |
| `B` | まばたき |
| `P` | 生存確認（`OK eye` と返す） |
| `S {json}` | ようす。micro:bit は json をそのまま BLE UART で送る |

micro:bit → スマホ（BLE UART、micro:bit の TX `6e400002-…` の indicate、1 行 1 json、改行区切り）

| キー | 意味 |
|---|---|
| `p` / `n` | 人がいる（1/0）／人数 |
| `d` | 距離 [m]（ステレオカメラ） |
| `e` / `ep` | 表情（FER+ の neutral happiness surprise sadness anger disgust contempt fear）／確からしさ |
| `k` / `nm` | 覚えている人（1）／名前（`\uXXXX` の ASCII で送る） |
| `c` / `z` | 会話中（1）／おやすみ中（1） |
| `t` / `f` | チップの温度 [℃]／人の検出の回数（回/秒。人がいないときはわざと少なくしている） |
| `vo` | 声の設定: [声の番号, 選べる声の数（0 = 変えられない）, 速さ, 感情の強さ] |
| `vl` | 選べる声の一覧（声 ID の先頭 4 文字。10 秒ごとに別の行で送る）。画面は `VOICE_INFO` の表で名前と特徴に直して出す |
| `ms` | 処理時間 [ms]（なめらかにした値）: [1 フレーム全体, 前処理, detect 全体, DRP-AI YOLO, C 前後処理, 顔, 距離, スマホへの送信] |
| `mb` / `age` | micro:bit から 5 秒ごと: micro:bit の温度 [℃]／ボードから最後に届いてからの秒（-1 = まだ） |
| `m` / `x` `y` / `b` | micro:bit から 250 ms ごと: 目の表情／黒目の位置（0..4 の 10 倍）／まばたきを始めた（1）。画面上の目を LED と同じ描き方で動かす |

スマホ → micro:bit → ボード（声を変える。micro:bit の RX `6e400003-…` に書く。1 行は 20 バイト以内）

| 行 | 意味 |
|---|---|
| `V v2` | 一覧の 2 番目の声にする（ボードに登録してある声の中から選ぶ。声 ID はスマホから送れない） |
| `V s1.05` | 話す速さ（0.7〜1.2） |
| `V e0.3` | 感情の強さ（0〜1） |
| `V t` | 試しに話す（会話中は話さない） |

micro:bit は `V ` で始まる行だけを USB シリアルでボードへ渡します。今の設定はようすの `vo` と `vl` で画面に出ます。
画面の声の一覧は、1 番目が「いつもの声」で、2 番目からは名前と特徴（例: ヒロ — 落ち着いた、ややハスキーな声）で選べます。

BLE へ書くのは micro:bit の送信ループ 1 か所だけです（`uartWriteString` は 20 バイトずつ送るので、2 か所から書くと行がまざるため）。

## 注意

- No Pairing なので、近くにいる人なら誰でもこの BLE の内容を読めます。名前を送りたくないときは、
  ボード側で名前を送らない設定にしてください。
- 表情は AI の推定で、外れることがあります（暗い部屋では「悲しそう」に寄りやすい）。
