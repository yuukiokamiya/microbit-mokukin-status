// 眼帯ロボット「もくきんのけん」の片目（micro:bit V2 の 5x5 LED）
// MakeCode (makecode.microbit.org) の「JavaScript」タブに全部貼り付けて使う。
//
// ・ひとりでも動く：ときどきまばたきして、きょろきょろする。
// ・USB シリアル（115200bps）で RZ/V2H から1行ずつ命令を受ける：
//     L x y        見る方向。カメラ画像の座標で -100..100（x は右が +、y は下が +）
//     M 表情 [ms]  表情を変える。ms を付けるとその時間だけで idle に戻る
//                  表情: idle listen think speak happy surprise sleep
//     B            まばたき
//     P            生存確認。"OK eye" と返す
//     S {json}     ようす（人・表情・名前・距離・温度）。json をそのまま BLE UART でスマホへ送る
// ・ボタン A：表情を順に切り替え（テスト用）／ボタン B：まばたき
// ・BLE UART（スマホの Bluefy で ble_status.html を開いてつなぐ）：
//     ボードからの S の json、250 ms ごとに目の状態、5 秒ごとに micro:bit の温度を送る（下の「BLE」）
//     スマホからの「V ...」（声の設定）は、USB シリアルでボードへ渡す
//   MakeCode での準備：
//     1. 「拡張機能」で bluetooth を追加（radio と一緒には使えないので、radio を外すか聞かれたら外す）
//     2. 歯車 →「プロジェクトの設定」で「No Pairing Required」を選ぶ（ペアリングなしでつながる）
//     3. 「ダウンロード」して micro:bit に書き込む

// ---- 設定 ----
const MIRROR = true   // true: カメラ画像の右にいる人を見るとき、黒目は見る人から見て左へ動く
const EYE_B = 180     // 目（赤く光る部分）の明るさ 0..255。黒目は消灯で表す
const LID_B = 120     // 閉じた目の線の明るさ
const DARK = 1.6      // 黒目の暗さ（大きいほど黒目のまわりまで暗くなる。1.0〜2.5）
const REACH = 1.4     // 黒目が真ん中から動く幅（マス）
const STEP_MS = 30    // 描画の間隔

// ---- 状態 ----
const MODES = ["idle", "listen", "think", "speak", "happy", "surprise", "sleep"]
let mode = "idle"
let modeUntil = 0     // 一時的な表情の終わり（0 = ずっと）
let lastLook = 0      // 最後に L を受けた時刻
let px = 2            // 黒目の今の位置（0..4、小数可）
let py = 2
let tx = 2            // 黒目の目標位置
let ty = 2
let nextWander = 0
let nextBlink = 0
let blinkStep = -1    // まばたき中のコマ番号（-1 = していない）
const BLINK = [0.5, 1, 1, 0.5]   // まばたきのまぶたの閉じ具合
let bleOn = false     // スマホが BLE でつながっている
let lastStatus = -1   // 最後に S を受けた時刻（-1 = まだ）
let outStatus = ""    // まだスマホへ送っていない S の json
let blinked = false   // 前に目の状態を送ってから、まばたきを始めた
let frame: number[] = []
for (let i = 0; i < 25; i++) frame.push(0)

// ---- 描画の部品 ----
function clearFrame() {
    for (let i = 0; i < 25; i++) frame[i] = 0
}

function dot(x: number, y: number, b: number) {
    if (x < 0 || x > 4 || y < 0 || y > 4) return
    const i = y * 5 + x
    if (b > frame[i]) frame[i] = b
}

// 赤く光る目（角を落とした形）と、消灯の黒目。
// 黒目の小数の位置を周りの LED の暗さで割り振るので、なめらかに動く
function eye(cx: number, cy: number, size: number, b: number) {
    for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
            if ((x == 0 || x == 4) && (y == 0 || y == 4)) continue   // 角は消灯
            const wx = Math.max(0, 1 - Math.abs(x - cx) / size)
            const wy = Math.max(0, 1 - Math.abs(y - cy) / size)
            const d = Math.min(1, DARK * Math.sqrt(wx * wy))      // 黒目にかかる LED はしっかり消す
            dot(x, y, Math.round(b * (1 - d)))
        }
    }
}

// まぶた。0 = 開いている、1 = 閉じている（真ん中に細い線が残る）
function lid(l: number) {
    const step = Math.round(l * 2)
    if (step >= 1) {
        for (let x = 0; x < 5; x++) {
            frame[x] = 0
            frame[20 + x] = 0
        }
    }
    if (step >= 2) {
        for (let x = 0; x < 5; x++) {
            frame[5 + x] = 0
            frame[15 + x] = 0
            frame[10 + x] = LID_B
        }
    }
}

function pattern(rows: string[], b: number) {
    for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
            if (rows[y].charAt(x) == "#") dot(x, y, b)
        }
    }
}

function show() {
    for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
            led.plotBrightness(x, y, frame[y * 5 + x])
        }
    }
}

function clamp(v: number, lo: number, hi: number) {
    return Math.max(lo, Math.min(hi, v))
}

// ---- 命令 ----
function setMode(m: string, ms: number) {
    if (MODES.indexOf(m) < 0) return
    mode = m
    modeUntil = ms > 0 ? control.millis() + ms : 0
    if (m == "surprise") blinkStep = -1
}

function look(x: number, y: number) {
    const sx = MIRROR ? -1 : 1
    tx = clamp(2 + sx * x / 100 * REACH, 2 - REACH * 0.85, 2 + REACH * 0.85)
    ty = clamp(2 + y / 100 * 0.8, 1.2, 2.8)
    lastLook = control.millis()
}

function blink() {
    if (blinkStep < 0) {
        blinkStep = 0
        blinked = true
    }
}

function command(line: string) {
    if (line.length > 0 && line.charAt(line.length - 1) == "\r") {
        line = line.substr(0, line.length - 1)
    }
    const a = line.split(" ")
    if (a.length == 0) return
    if (a[0] == "L" && a.length >= 3) {
        look(parseInt(a[1]), parseInt(a[2]))
    } else if (a[0] == "M" && a.length >= 2) {
        setMode(a[1], a.length >= 3 ? parseInt(a[2]) : 0)
    } else if (a[0] == "B") {
        blink()
    } else if (a[0] == "P") {
        serial.writeLine("OK eye")
    } else if (a[0] == "S" && line.length > 2) {
        lastStatus = control.millis()
        outStatus = line.substr(2)          // 送るのは下の送信ループ（BLE へ書くのは 1 か所だけ）
    }
}

// ---- BLE（スマホへようすを送る） ----
// 送るもの（1 行 1 json）:
//   250 ms ごと  {"m":表情,"x":黒目の位置x10,"y":同,"b":まばたきした(1)}  → ブラウザが同じ目を描く
//   届いたら     ボードからの S の json
//   5 秒ごと     {"mb":micro:bit の温度,"age":最後に S を受けてからの秒}
// uartWriteString は 20 バイトずつに分けて送るので、2 か所から同時に書くと行がまざる。
// そのため書くのはこのループだけにしている。
bluetooth.onBluetoothConnected(function () {
    bleOn = true
})
bluetooth.onBluetoothDisconnected(function () {
    bleOn = false
})
bluetooth.startUartService()
// スマホ → ボード：「V ...」（声の設定。v2 = 声 2、s1.05 = 速さ、e0.3 = 感情の強さ、t = 試しに話す）を
// そのまま USB シリアルでボードへ渡す。ほかの行は捨てる（近くの誰でもつなげるので、渡すのは V だけ）
bluetooth.onUartDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    let v = bluetooth.uartReadUntil(serial.delimiters(Delimiters.NewLine))
    if (v.length > 0 && v.charAt(v.length - 1) == "\r") v = v.substr(0, v.length - 1)
    if (v.length >= 3 && v.length <= 16 && v.substr(0, 2) == "V ") serial.writeLine(v)
})
let nextMb = 0
basic.forever(function () {
    basic.pause(250)
    if (!bleOn) {
        outStatus = ""
        return
    }
    bluetooth.uartWriteString("{\"m\":\"" + mode + "\",\"x\":" + Math.round(px * 10) + ",\"y\":" + Math.round(py * 10)
        + (blinked ? ",\"b\":1" : "") + "}\n")
    blinked = false
    if (outStatus.length > 0) {
        const s = outStatus
        outStatus = ""
        bluetooth.uartWriteString(s + "\n")
    }
    if (control.millis() > nextMb) {
        nextMb = control.millis() + 5000
        const age = lastStatus < 0 ? -1 : Math.idiv(control.millis() - lastStatus, 1000)
        bluetooth.uartWriteString("{\"mb\":" + input.temperature() + ",\"age\":" + age + "}\n")
    }
})

serial.redirectToUSB()
serial.setRxBufferSize(254)   // S の行は 200 バイト近くになる（既定の 20 バイトでは切れる。最大 255）
serial.setBaudRate(BaudRate.BaudRate115200)
serial.onDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    command(serial.readUntil(serial.delimiters(Delimiters.NewLine)))
})

input.onButtonPressed(Button.A, function () {
    const i = (MODES.indexOf(mode) + 1) % MODES.length
    setMode(MODES[i], 0)
})
input.onButtonPressed(Button.B, function () {
    blink()
})

// ---- 毎コマの処理 ----
led.setDisplayMode(DisplayMode.Greyscale)
basic.forever(function () {
    const now = control.millis()
    if (modeUntil > 0 && now > modeUntil) setMode("idle", 0)
    const tracking = now - lastLook < 2500

    // 目標の位置
    if (mode == "think") {
        tx = 2 + 0.9 * Math.sin(now / 700)
        ty = 1.2
    } else if (mode == "listen" && !tracking) {
        tx = 2
        ty = 2
    } else if (!tracking && now > nextWander) {
        tx = 2 + randint(-12, 12) / 10
        ty = 2 + randint(-6, 6) / 10
        nextWander = now + randint(1200, 4000)
    }
    // ゆっくり近づける（surprise はすぐ真ん中へ）
    if (mode == "surprise") {
        px = 2
        py = 2
    } else {
        px += (tx - px) * 0.25
        py += (ty - py) * 0.25
    }

    // まばたき（happy / surprise / sleep の間はしない）
    const canBlink = mode != "happy" && mode != "surprise" && mode != "sleep"
    if (canBlink && blinkStep < 0 && now > nextBlink) {
        blinkStep = 0
        blinked = true
    }
    if (blinkStep >= 0 && blinkStep < BLINK.length) {
        // 進める処理は描画のあと
    } else if (blinkStep >= BLINK.length) {
        blinkStep = -1
        nextBlink = now + randint(2000, 6000)
    }

    // 描画
    clearFrame()
    if (mode == "happy") {
        pattern([".....", ".###.", "#...#", ".....", "....."], 200)
    } else if (mode == "surprise") {
        eye(2, 2, 0.8, 255)                                   // 驚き：目全体が明るく、黒目が小さい
    } else if (mode == "sleep") {
        const b = Math.round(10 + 50 * (1 + Math.sin(now / 800)) / 2)
        for (let x = 0; x < 5; x++) dot(x, 2, b)
    } else {
        let size = 1.3
        let b = EYE_B
        if (mode == "listen") size = 1.7                      // よく聞いている：黒目が大きい
        if (mode == "speak") b = Math.round(EYE_B * (0.7 + 0.3 * Math.abs(Math.sin(now / 120))))  // 話す：目が脈打つ
        eye(px, py, size, b)
        if (blinkStep >= 0 && blinkStep < BLINK.length) {
            lid(BLINK[blinkStep])
            blinkStep++
        }
    }
    show()
    basic.pause(STEP_MS)
})
