import Decimal from "decimal.js"

/**
 * In the View layer, Price is represented as a string derived from a ratio string + PriceType.
 */
export type Price = string

const ZERO: Decimal = new Decimal(0)
const TWO: Decimal = new Decimal(2)
const ONE: Decimal = new Decimal(1)
const NEG_ONE: Decimal = new Decimal(-1)
const NEG_ONE_HUNDRED: Decimal = new Decimal(-100)
const ONE_HUNDRED: Decimal = new Decimal(100)

/**
 * toPrice 的進階格式化選項。
 */
export interface ToPriceOptions {
    /**
     * 最多小數位數（適用於 DECIMAL / HK / MALAY / INDO），預設 2。
     */
    maxDecimalPlaces?: number
    /**
     * 最少小數位數（補尾零用，例如設 2 會將 1.5 顯示為 1.50），預設 2。
     * 若大於 maxDecimalPlaces，會自動限制為 maxDecimalPlaces。
     */
    minDecimalPlaces?: number
    /**
     * 進位模式，預設 Decimal.ROUND_DOWN（無條件捨去／向零截斷）。
     */
    roundingMode?: Decimal.Rounding
    /**
     * 當 ratio <= 1 時的處理策略：
     * - "fallback-decimal"（預設）：回傳格式化後的歐洲盤 Decimal 數值
     * - "placeholder"：回傳 placeholder 字串
     */
    nonPositiveOddsStrategy?: "fallback-decimal" | "placeholder"
    /**
     * 非法輸入或 placeholder 模式下的顯示字串，預設 "-"。
     */
    placeholder?: string
    /**
     * 英式盤（FRACTIONAL）連分數最簡近似的最大分母，預設 100。
     */
    maxFractionalDenominator?: number
}

const DEFAULT_MAX_DECIMAL_PLACES = 2
const DEFAULT_MIN_DECIMAL_PLACES = 2
const DEFAULT_ROUNDING_MODE: Decimal.Rounding = Decimal.ROUND_DOWN
const DEFAULT_NON_POSITIVE_ODDS_STRATEGY = "fallback-decimal" as const
const DEFAULT_PLACEHOLDER = "-"
const DEFAULT_MAX_FRACTIONAL_DENOMINATOR = 100

/**
 * 將 Decimal 依照指定的最大／最小小數位數與進位模式格式化為字串，並正規化 "-0" 為 "0"。
 */
function formatDecimal(
    value: Decimal,
    maxDecimalPlaces: number,
    minDecimalPlaces: number,
    roundingMode: Decimal.Rounding,
): string {
    const safeMax = Math.max(0, Math.floor(maxDecimalPlaces))
    const safeMin = Math.min(safeMax, Math.max(0, Math.floor(minDecimalPlaces)))

    let rounded = value.toDecimalPlaces(safeMax, roundingMode)
    // 正規化 "-0"，避免出現 "-0" 或 "-0.00"
    if (rounded.isZero()) {
        rounded = ZERO
    }

    if (safeMin === safeMax) {
        return rounded.toFixed(safeMax)
    }

    const fixed = rounded.toFixed(safeMax)
    const dotIndex = fixed.indexOf(".")
    if (dotIndex === -1) {
        return safeMin > 0 ? `${fixed}.${"0".repeat(safeMin)}` : fixed
    }

    const intPart = fixed.slice(0, dotIndex)
    const decPart = fixed.slice(dotIndex + 1)
    let trimmedDec = decPart.replace(/0+$/, "")
    if (trimmedDec.length < safeMin) {
        trimmedDec = trimmedDec.padEnd(safeMin, "0")
    }

    return trimmedDec.length > 0 ? `${intPart}.${trimmedDec}` : intPart
}

/**
 * 使用連分數展開（含半漸近分數比較）求淨賠率（net > 0）在指定最大分母下的最簡近似分數。
 * 使用 BigInt 進行精確整數運算，避免浮點數或十進位除法截斷誤差。
 */
function toFractional(net: Decimal, maxDenominator: number): string {
    const safeMaxDen = BigInt(Math.max(1, Math.floor(maxDenominator)))
    const intPartDecimal = net.floor()
    const fracDecimal = net.sub(intPartDecimal)
    const intPart = BigInt(intPartDecimal.toFixed(0))

    if (fracDecimal.isZero()) {
        return `${intPart.toString()}/1`
    }

    // 將小數部分 (0 < frac < 1) 轉為精確有理數 origNum / origDen
    const fracStr = fracDecimal.toFixed()
    const decDigits = fracStr.split(".")[1] ?? ""
    const origNum = BigInt(decDigits)
    const origDen = 10n ** BigInt(decDigits.length)

    let num = origNum
    let den = origDen

    let p0 = 0n
    let q0 = 1n
    let p1 = 1n
    let q1 = 0n

    let bestP = 0n
    let bestQ = 1n

    while (den !== 0n) {
        const a = num / den
        const rem = num % den

        const p2 = a * p1 + p0
        const q2 = a * q1 + q0

        if (q2 > safeMaxDen) {
            // 計算最大合法半漸近分數（semi-convergent），並比較與目標值的誤差
            const k = (safeMaxDen - q0) / q1
            if (k > 0n) {
                const pSemi = k * p1 + p0
                const qSemi = k * q1 + q0

                const diffSemi = origNum * qSemi - pSemi * origDen
                const absDiffSemi = diffSemi < 0n ? -diffSemi : diffSemi
                const diffPrev = origNum * q1 - p1 * origDen
                const absDiffPrev = diffPrev < 0n ? -diffPrev : diffPrev

                if (absDiffSemi * q1 < absDiffPrev * qSemi) {
                    bestP = pSemi
                    bestQ = qSemi
                } else {
                    bestP = p1
                    bestQ = q1
                }
            } else {
                bestP = p1
                bestQ = q1
            }
            break
        }

        p0 = p1
        q0 = q1
        p1 = p2
        q1 = q2
        bestP = p1
        bestQ = q1

        num = den
        den = rem
    }

    let finalNum = intPart * bestQ + bestP
    let finalDen = bestQ

    // 當原始 ratio > 1 但極接近 1 導致近似為 0/1 時，確保回傳最小正分數 1/maxDen
    if (finalNum === 0n) {
        finalNum = 1n
        finalDen = safeMaxDen
    }

    return `${finalNum.toString()}/${finalDen.toString()}`
}

/**
 * Converts a ratio string to a Price string based on the specified PriceType.
 * @param valueString The ratio string to convert, 這個就是後端收到的Ratio(string).
 * @param priceType The type of price to convert to, 指定前端要顯示的PriceType.
 * @param options 進階格式化選項（可選）.
 * @returns The formatted Price string.
 */
export function toPrice(
    valueString: string,
    priceType: PriceType,
    options?: ToPriceOptions,
): Price {
    const maxDecimalPlaces = options?.maxDecimalPlaces ?? DEFAULT_MAX_DECIMAL_PLACES
    const minDecimalPlaces = options?.minDecimalPlaces ?? DEFAULT_MIN_DECIMAL_PLACES
    const roundingMode = options?.roundingMode ?? DEFAULT_ROUNDING_MODE
    const nonPositiveOddsStrategy = options?.nonPositiveOddsStrategy ?? DEFAULT_NON_POSITIVE_ODDS_STRATEGY
    const placeholder = options?.placeholder ?? DEFAULT_PLACEHOLDER
    const maxFractionalDenominator = options?.maxFractionalDenominator ?? DEFAULT_MAX_FRACTIONAL_DENOMINATOR

    let valueDecimal: Decimal
    try {
        valueDecimal = new Decimal(valueString)
    } catch (e) {
        console.error(`Invalid decimal string provided: ${valueString}, priceType: ${priceTypeToString(priceType)}[${priceType}]`, e)
        return placeholder
    }

    if (!valueDecimal.isFinite()) {
        console.error(`Non-finite decimal string provided: ${valueString}, priceType: ${priceTypeToString(priceType)}[${priceType}]`)
        return placeholder
    }

    // 當 ratio <= 1（例如退款 1、半輸 0.5、全輸 0）時，各盤口轉換在數學或語意上無定義
    if (valueDecimal.lessThanOrEqualTo(ONE)) {
        if (nonPositiveOddsStrategy === "placeholder") {
            return placeholder
        }
        return formatDecimal(valueDecimal, maxDecimalPlaces, minDecimalPlaces, roundingMode)
    }

    switch (priceType) {
    case PriceType.DECIMAL:
        return formatDecimal(valueDecimal, maxDecimalPlaces, minDecimalPlaces, roundingMode)
    case PriceType.MONEY_LINE:
        if (valueDecimal.greaterThanOrEqualTo(TWO)) {
            const raw = valueDecimal.sub(ONE).mul(ONE_HUNDRED)
            return "+" + formatDecimal(raw, 0, 0, roundingMode)
        } else {
            const raw = NEG_ONE_HUNDRED.div(valueDecimal.sub(ONE))
            return formatDecimal(raw, 0, 0, roundingMode)
        }
    case PriceType.HK:
        return formatDecimal(valueDecimal.sub(ONE), maxDecimalPlaces, minDecimalPlaces, roundingMode)
    case PriceType.MALAY:
        if (valueDecimal.greaterThanOrEqualTo(TWO)) {
            const raw = NEG_ONE.div(valueDecimal.sub(ONE))
            return formatDecimal(raw, maxDecimalPlaces, minDecimalPlaces, roundingMode)
        } else {
            // 當馬來盤是正數（香港賠率小於 1.00）時，它與香港盤相同
            return formatDecimal(valueDecimal.sub(ONE), maxDecimalPlaces, minDecimalPlaces, roundingMode)
        }
    case PriceType.INDO:
        if (valueDecimal.greaterThanOrEqualTo(TWO)) {
            return formatDecimal(valueDecimal.sub(ONE), maxDecimalPlaces, minDecimalPlaces, roundingMode)
        } else {
            const raw = NEG_ONE.div(valueDecimal.sub(ONE))
            return formatDecimal(raw, maxDecimalPlaces, minDecimalPlaces, roundingMode)
        }
    case PriceType.FRACTIONAL:
        return toFractional(valueDecimal.sub(ONE), maxFractionalDenominator)
    default:
        return formatDecimal(valueDecimal, maxDecimalPlaces, minDecimalPlaces, roundingMode)
    }
}

/**
 * Enum representing different types of price displays.
 * 1: European odds (decimal format), 歐洲盤, 即最常見的分數式
 * 2: American odds (moneyline format), 美金盤
 * 3: Hong Kong odds, 香港盤 (歐洲盤 - 1)
 * 4: Malaysian odds, 馬來盤
 * 5: Indonesian odds, 印尼盤
 * 6: UK/Fractional odds, 英式盤, 例：500/100,  表示下注 100 賺 500
 */
export enum PriceType {
    DECIMAL = 1, // European odds (decimal format)
    MONEY_LINE, // American odds
    HK, // Hong Kong odds
    MALAY, // Malaysian odds
    INDO, // Indonesian odds
    FRACTIONAL, // UK/Fractional odds
}

export const PriceTypes: PriceType[] = [
    PriceType.DECIMAL,
    PriceType.MONEY_LINE,
    PriceType.FRACTIONAL,
    PriceType.MALAY,
    PriceType.INDO,
    PriceType.HK,
]

export const priceTypeStrMap: Record<PriceType, string> = {
    [PriceType.DECIMAL]: "Decimal",
    [PriceType.MONEY_LINE]: "Money Line",
    [PriceType.HK]: "HK",
    [PriceType.MALAY]: "Malay",
    [PriceType.INDO]: "Indo",
    [PriceType.FRACTIONAL]: "Fractional",
}

/**
 * Checks if a given PriceType is valid based on the Go definition (1 to 6).
 * @param p The PriceType to validate.
 * @returns True if valid, false otherwise.
 */
export function isPriceTypeValid(p: PriceType): boolean {
    return p >= PriceType.DECIMAL && p <= PriceType.FRACTIONAL
}

/**
 * Gets the string representation of a PriceType.
 * @param p The PriceType.
 * @returns The string representation, or "Unknown PriceType" if not found.
 */
export function priceTypeToString(p: PriceType): string {
    return priceTypeStrMap[p] || "Unknown PriceType"
}
