import fs from "fs"
import path from "path"

import { parse } from "csv-parse/sync"
import Decimal from "decimal.js"
import { PriceType, PriceTypes, toPrice } from "../src/price"

type PriceConversion = {
    Decimal: string
    HK: string
    Malay: string
    Indo: string
    UK: string
    US: string
}

function gcd(a: number, b: number): number {
    let x = Math.abs(a)
    let y = Math.abs(b)
    while (y !== 0) {
        const temp = y
        y = x % y
        x = temp
    }
    return x
}

describe("toPrice", () => {
    test("CSV 對照表：轉換所有盤口格式並套用預設截斷與最簡分數規則", () => {
        const filePath = path.resolve(__dirname, "__fixtures__", "price-conversions.csv")
        const fileContent = fs.readFileSync(filePath, "utf-8")

        const records: PriceConversion[] = parse(fileContent, {
            columns: true,
            skip_empty_lines: true,
        })

        records.forEach(row => {
            const decimal = toPrice(row.Decimal, PriceType.DECIMAL)
            const hk = toPrice(row.Decimal, PriceType.HK)
            const malay = toPrice(row.Decimal, PriceType.MALAY)
            const indo = toPrice(row.Decimal, PriceType.INDO)
            const uk = toPrice(row.Decimal, PriceType.FRACTIONAL)
            const us = toPrice(row.Decimal, PriceType.MONEY_LINE)

            expect(decimal).toBe(new Decimal(row.Decimal).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2))
            expect(hk).toBe(new Decimal(row.HK).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2))
            expect(malay).toBe(new Decimal(row.Malay).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2))
            expect(indo).toBe(new Decimal(row.Indo).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2))

            const expectedUsNum = new Decimal(row.US).toDecimalPlaces(0, Decimal.ROUND_DOWN)
            const expectedUs = expectedUsNum.isPositive()
                ? `+${expectedUsNum.toFixed(0)}`
                : expectedUsNum.toFixed(0)
            expect(us).toBe(expectedUs)

            // 驗證英式盤為最簡分數且等於原始 UK 分數
            const [ukNumStr, ukDenStr] = uk.split("/")
            const ukNum = Number(ukNumStr)
            const ukDen = Number(ukDenStr)
            expect(Number.isInteger(ukNum)).toBe(true)
            expect(Number.isInteger(ukDen)).toBe(true)
            expect(ukNum).toBeGreaterThan(0)
            expect(ukDen).toBeGreaterThan(0)
            expect(ukDen).toBeLessThanOrEqual(100)
            expect(gcd(ukNum, ukDen)).toBe(1)

            const [rawNumStr, rawDenStr] = row.UK.split("/")
            const expectedFractionalVal = new Decimal(rawNumStr).div(rawDenStr)
            const actualFractionalVal = new Decimal(ukNum).div(ukDen)
            expect(actualFractionalVal.equals(expectedFractionalVal)).toBe(true)
        })
    })

    test("預設顯示：固定 2 位小數（補尾零、無條件捨去）、美金盤整數、英式盤連分數約分", () => {
        expect(toPrice("1.50", PriceType.DECIMAL)).toBe("1.50")
        expect(toPrice("1.5", PriceType.DECIMAL)).toBe("1.50")
        expect(toPrice("1.50", PriceType.MONEY_LINE)).toBe("-200")
        expect(toPrice("1.50", PriceType.HK)).toBe("0.50")
        expect(toPrice("1.50", PriceType.MALAY)).toBe("0.50")
        expect(toPrice("1.50", PriceType.INDO)).toBe("-2.00")
        expect(toPrice("1.50", PriceType.FRACTIONAL)).toBe("1/2")

        expect(toPrice("1.68", PriceType.DECIMAL)).toBe("1.68")
        expect(toPrice("1.68", PriceType.MONEY_LINE)).toBe("-147")
        expect(toPrice("1.68", PriceType.HK)).toBe("0.68")
        expect(toPrice("1.68", PriceType.MALAY)).toBe("0.68")
        expect(toPrice("1.68", PriceType.INDO)).toBe("-1.47")
        expect(toPrice("1.68", PriceType.FRACTIONAL)).toBe("17/25")

        expect(toPrice("2.15", PriceType.DECIMAL)).toBe("2.15")
        expect(toPrice("2.15", PriceType.MONEY_LINE)).toBe("+115")
        expect(toPrice("2.15", PriceType.HK)).toBe("1.15")
        // -1 / 1.15 = -0.869565... -> 無條件捨去為 -0.86
        expect(toPrice("2.15", PriceType.MALAY)).toBe("-0.86")
        expect(toPrice("2.15", PriceType.INDO)).toBe("1.15")
        expect(toPrice("2.15", PriceType.FRACTIONAL)).toBe("23/20")

        const irrational = "3.1428571428571428571"
        expect(toPrice(irrational, PriceType.DECIMAL)).toBe("3.14")
        expect(toPrice(irrational, PriceType.MONEY_LINE)).toBe("+214")
        expect(toPrice(irrational, PriceType.HK)).toBe("2.14")
        expect(toPrice(irrational, PriceType.MALAY)).toBe("-0.46")
        expect(toPrice(irrational, PriceType.INDO)).toBe("2.14")
        expect(toPrice(irrational, PriceType.FRACTIONAL)).toBe("15/7")
    })

    test("邊界值 ratio <= 1（退款、半輸、全輸）：預設 fallback 為歐洲盤 Decimal", () => {
        const cases: Array<[string, string]> = [
            ["1", "1.00"],
            ["1.00", "1.00"],
            ["0.5", "0.50"],
            ["0", "0.00"],
        ]

        for (const [ratio, expected] of cases) {
            for (const priceType of PriceTypes) {
                expect(toPrice(ratio, priceType)).toBe(expected)
            }
        }
    })

    test("邊界值 ratio <= 1：支援 placeholder 策略與自訂佔位符", () => {
        for (const priceType of PriceTypes) {
            expect(toPrice("1", priceType, { nonPositiveOddsStrategy: "placeholder" })).toBe("-")
            expect(toPrice("0.5", priceType, { nonPositiveOddsStrategy: "placeholder", placeholder: "--" })).toBe("--")
            expect(toPrice("0", priceType, { nonPositiveOddsStrategy: "placeholder", placeholder: "N/A" })).toBe("N/A")
        }
    })

    test("非法輸入與非有限數值（NaN / Infinity）：回傳 '-' 或自訂 placeholder", () => {
        const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {})
        const invalidInputs = ["", "   ", "abc", "NaN", "Infinity", "-Infinity"]

        for (const input of invalidInputs) {
            expect(toPrice(input, PriceType.DECIMAL)).toBe("-")
            expect(toPrice(input, PriceType.MONEY_LINE, { placeholder: "--" })).toBe("--")
        }

        expect(errorSpy).toHaveBeenCalledTimes(invalidInputs.length * 2)
        errorSpy.mockRestore()
    })

    test("正規化 '-0'：進位為零時不應帶負號", () => {
        expect(toPrice("-0", PriceType.DECIMAL)).toBe("0.00")
        expect(toPrice("-0.0000001", PriceType.DECIMAL)).toBe("0.00")
        expect(toPrice("-0.0000001", PriceType.DECIMAL, {
            maxDecimalPlaces: 0,
            minDecimalPlaces: 0,
            roundingMode: Decimal.ROUND_HALF_UP,
        })).toBe("0")
        expect(toPrice("-0.004", PriceType.DECIMAL, {
            maxDecimalPlaces: 2,
            minDecimalPlaces: 2,
            roundingMode: Decimal.ROUND_HALF_UP,
        })).toBe("0.00")
    })

    test("options 彈性：自訂小數位數、進位方式與最小位數限制", () => {
        // 最多 6 位、不補尾零
        expect(toPrice("1.500000", PriceType.DECIMAL, { maxDecimalPlaces: 6, minDecimalPlaces: 0 })).toBe("1.5")
        expect(toPrice("1.500001", PriceType.DECIMAL, { maxDecimalPlaces: 6, minDecimalPlaces: 0 })).toBe("1.500001")
        expect(toPrice("2.00", PriceType.DECIMAL, { maxDecimalPlaces: 6, minDecimalPlaces: 0 })).toBe("2")
        // 至少 2 位、最多 6 位
        expect(toPrice("1.5", PriceType.DECIMAL, { maxDecimalPlaces: 6, minDecimalPlaces: 2 })).toBe("1.50")
        expect(toPrice("1.500001", PriceType.DECIMAL, { maxDecimalPlaces: 6, minDecimalPlaces: 2 })).toBe("1.500001")
        // minDecimalPlaces 若大於 maxDecimalPlaces，自動以 maxDecimalPlaces 為準
        expect(toPrice("1.56", PriceType.DECIMAL, { maxDecimalPlaces: 0 })).toBe("1")

        // 四捨五入模式
        expect(toPrice("2.15", PriceType.MALAY, { roundingMode: Decimal.ROUND_HALF_UP })).toBe("-0.87")
        expect(toPrice("1.689", PriceType.DECIMAL, { roundingMode: Decimal.ROUND_HALF_UP })).toBe("1.69")
        expect(toPrice("1.689", PriceType.DECIMAL, { roundingMode: Decimal.ROUND_DOWN })).toBe("1.68")
        expect(toPrice("1.67", PriceType.MONEY_LINE, { roundingMode: Decimal.ROUND_HALF_UP })).toBe("-149")
        expect(toPrice("2.156", PriceType.MONEY_LINE, { roundingMode: Decimal.ROUND_HALF_UP })).toBe("+116")
        expect(toPrice("2.156", PriceType.MONEY_LINE, { roundingMode: Decimal.ROUND_DOWN })).toBe("+115")
    })

    test("英式盤連分數最簡近似的各種邊界案例", () => {
        expect(toPrice("2.00", PriceType.FRACTIONAL)).toBe("1/1")
        expect(toPrice("1.333333", PriceType.FRACTIONAL)).toBe("1/3")
        expect(toPrice("2.666667", PriceType.FRACTIONAL)).toBe("5/3")
        // 極接近 1 的正賠率（ratio > 1），預設最大分母 100 時應回傳 1/100 而非 0/1
        expect(toPrice("1.001", PriceType.FRACTIONAL)).toBe("1/100")
        expect(toPrice("1.001", PriceType.FRACTIONAL, { maxFractionalDenominator: 1000 })).toBe("1/1000")
        // 極接近 2 的賠率
        expect(toPrice("1.999", PriceType.FRACTIONAL)).toBe("1/1")
        // 超大串關賠率（驗證 BigInt 不溢位）
        expect(toPrice("100001.5", PriceType.FRACTIONAL)).toBe("200001/2")
    })
})
