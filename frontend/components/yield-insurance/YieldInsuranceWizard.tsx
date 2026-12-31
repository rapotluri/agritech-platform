"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { toast } from "sonner"
import apiClient from "@/lib/apiClient"
import { useCreateProduct } from "@/lib/hooks"
import { mapYieldToProduct, validateProductData } from "@/lib/productMappers"
import { formatYieldNumber, formatYieldPercent } from "@/lib/yieldProduct"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SimpleTooltip } from "@/components/ui/tooltip"
import {
  DEFAULT_ASSUMPTIONS,
  ParsedYieldFile,
  TermsheetDetails,
  YieldPortfolio,
  YieldPriceOption,
} from "./types"

const STEPS = ["Yield file", "Cover", "Price", "Term sheet"]

const TERM_HELP = {
  reference: "The normal yield for this area. Coverage is a percentage of this yield.",
  trigger: "A payout starts when the area average yield falls below this level.",
  coverage: "The share of the reference yield that is protected. At 80%, a payout starts below 80% of the reference yield.",
  sumInsured: "The most the policy pays per hectare.",
  exit: "At or below this yield, the policy pays the full sum insured. Zero means the payout keeps rising until the yield reaches zero.",
}

export default function YieldInsuranceWizard() {
  const router = useRouter()
  const createProduct = useCreateProduct()
  const [step, setStep] = useState(1)
  const [parsed, setParsed] = useState<ParsedYieldFile | null>(null)
  const [crop, setCrop] = useState("")
  const [season, setSeason] = useState("")
  const [farmingSystem, setFarmingSystem] = useState("")
  const [units, setUnits] = useState<string[]>([])
  const [selectedQuotes, setSelectedQuotes] = useState<{ unit: string; coverage: number }[]>([])
  const [previewUnit, setPreviewUnit] = useState("")
  const [sumInsured, setSumInsured] = useState("500")
  const [zeroConfirmed, setZeroConfirmed] = useState(false)
  const [portfolio, setPortfolio] = useState<YieldPortfolio | null>(null)
  const [busy, setBusy] = useState(false)
  const [details, setDetails] = useState<TermsheetDetails>({
    productName: "",
    insurer: "",
    unitLevel: "Area",
    salesCutoff: "",
    coverageStart: "",
    coverageEnd: "",
    settlementDate: "",
    measurementMethod: "Official statistics",
    fallback: "If the official yield is unavailable, settlement uses the agreed fallback measurement named in the policy.",
    currency: "USD",
    areaUnit: "ha",
    coveredPerils: "Any cause that reduces the area average yield, including drought, flood, pest, and disease.",
    exclusions: "Losses caused by war, nuclear events, or failure to follow the agreed measurement rules.",
    notes: "",
  })

  const scopedRows = useMemo(() => {
    if (!parsed) return []
    return parsed.observations.filter((row) =>
      (!crop || row.crop === crop) &&
      (!season || row.season === season) &&
      (!farmingSystem || !row.farming_system || row.farming_system === farmingSystem)
    )
  }, [parsed, crop, season, farmingSystem])

  const parentUnit = useMemo(() => {
    const parents = scopedRows.map((row) => row.parent_unit).filter(Boolean) as string[]
    if (parents.length) return parents.sort()[0]
    if (parsed?.catalog.units.includes("Cambodia")) return "Cambodia"
    return ""
  }, [parsed, scopedRows])

  const availableUnits = useMemo(() => {
    return Array.from(new Set(scopedRows.map((row) => row.unit).filter((unit) => unit !== parentUnit))).sort()
  }, [scopedRows, parentUnit])

  const farmingSystems = useMemo(() => {
    if (!parsed) return []
    return Array.from(new Set(
      parsed.observations
        .filter((row) => (!crop || row.crop === crop) && (!season || row.season === season))
        .map((row) => row.farming_system || "All producers")
    )).sort()
  }, [parsed, crop, season])

  const yieldBasis = useMemo(() => {
    const rows = scopedRows.filter((row) => units.includes(row.unit))
    const planted = rows.length > 0 && rows.every((row) => row.planted_area && row.production != null)
    return planted ? "planted" : "harvested"
  }, [scopedRows, units])

  const hasZeroYield = useMemo(() => {
    return scopedRows.some((row) => units.includes(row.unit) && row.yield === 0)
  }, [scopedRows, units])

  useEffect(() => {
    if (farmingSystems.length && !farmingSystems.includes(farmingSystem)) {
      setFarmingSystem(farmingSystems[0])
    }
  }, [farmingSystems, farmingSystem])

  const placeLabel = parentUnit === "Cambodia" || parsed?.observations.some((row) => row.country === "Cambodia")
    ? "Province"
    : "Area"

  const selectedOptions = useMemo(() => {
    if (!portfolio) return []
    return selectedQuotes.flatMap((quote) => {
      const unit = portfolio.units.find((item) => item.unit === quote.unit)
      const option = unit?.options.find((item) => item.coverage === quote.coverage && item.status === "priced")
      return option ? [{ unit: quote.unit, option }] : []
    })
  }, [portfolio, selectedQuotes])

  const previewOption = useMemo(() => {
    const unit = portfolio?.units.find((item) => item.unit === previewUnit)
    return unit?.options.find((item) => item.status !== "priced") || null
  }, [portfolio, previewUnit])

  const downloadTemplate = async () => {
    const response = await apiClient.get("/api/yield-insurance/template", { responseType: "blob" })
    const url = URL.createObjectURL(response.data)
    const link = document.createElement("a")
    link.href = url
    link.download = "yield_history_template.csv"
    link.click()
    URL.revokeObjectURL(url)
  }

  const onUpload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const body = new FormData()
      body.append("file", file)
      const response = await apiClient.post("/api/yield-insurance/parse", body, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      const data = response.data as ParsedYieldFile
      const nextCrop = data.catalog.crops[0] || ""
      const nextSeason = data.catalog.seasons[0] || ""
      const nextSystem = data.catalog.farming_systems[0] || ""
      setParsed(data)
      setCrop(nextCrop)
      setSeason(nextSeason)
      setFarmingSystem(nextSystem)
      setUnits([])
      setZeroConfirmed(false)
      setPortfolio(null)
      toast.success("Yield file loaded")
    } catch (error: any) {
      toast.error(error?.response?.data?.detail || "Could not read the yield file")
    } finally {
      setBusy(false)
    }
  }

  const price = async () => {
    if (!parsed || !units.length) return
    setBusy(true)
    try {
      const response = await apiClient.post("/api/yield-insurance/price", {
        observations: parsed.observations,
        crop,
        season,
        farming_system: farmingSystem || null,
        yield_basis: yieldBasis,
        units,
        parent_unit: parentUnit || null,
        coverage_levels: [0.7, 0.8, 0.9],
        exit_level: 0,
        sum_insured: Number(sumInsured) || 0,
        zero_confirmed: zeroConfirmed,
        assumptions: DEFAULT_ASSUMPTIONS,
      })
      const data = response.data as YieldPortfolio
      setPortfolio(data)
      setSelectedQuotes([])
      setPreviewUnit("")
      setDetails((current) => ({
        ...current,
        unitLevel: placeLabel,
        productName: current.productName || `${crop} ${season} yield cover`,
      }))
      setStep(3)
    } catch (error: any) {
      toast.error(error?.response?.data?.detail || "Pricing failed")
    } finally {
      setBusy(false)
    }
  }

  const exportAppendix = async () => {
    if (!portfolio) return
    const response = await apiClient.post("/api/yield-insurance/export", { portfolio }, { responseType: "blob" })
    const url = URL.createObjectURL(response.data)
    const link = document.createElement("a")
    link.href = url
    link.download = "yield_calculation_details.xlsx"
    link.click()
    URL.revokeObjectURL(url)
  }

  const saveProduct = async (status: "draft" | "live") => {
    if (!selectedOptions.length || !portfolio) {
      toast.error("Select at least one premium before saving")
      return
    }
    const products = selectedOptions.map(({ unit, option }) => {
      const coverageLabel = formatYieldPercent(option.coverage, 0)
      const baseName = details.productName.trim() || `${crop} ${season} yield cover`
      return mapYieldToProduct({
        details: {
          ...details,
          productName: selectedOptions.length === 1 ? baseName : `${baseName} ${unit} ${coverageLabel}`,
        },
        crop,
        season,
        farmingSystem,
        unit,
        yieldBasis,
        option,
        portfolio,
        status,
      })
    })
    const errors = products.flatMap((product) => validateProductData(product))
    if (errors.length) {
      toast.error(errors[0])
      return
    }
    try {
      for (const product of products) {
        await createProduct.mutateAsync(product)
      }
      router.push("/protected/operations-dashboard/products")
    } catch {
      toast.error("Could not save the products")
    }
  }

  const toggleQuote = (unit: string, coverage: number) => {
    setPreviewUnit("")
    setSelectedQuotes((current) => {
      const exists = current.some((quote) => quote.unit === unit && quote.coverage === coverage)
      if (exists) return current.filter((quote) => !(quote.unit === unit && quote.coverage === coverage))
      return [...current, { unit, coverage }]
    })
  }

  const fileSummary = parsed
    ? `${parsed.catalog.crops[0] || "Crop"} yields for ${parsed.catalog.units.filter((unit) => unit !== "Cambodia").length} areas, ${parsed.catalog.year_min} to ${parsed.catalog.year_max}.`
    : ""

  return (
    <div className="p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Yield Insurance</h1>
        <p className="text-gray-600">Create a yield insurance term sheet.</p>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {STEPS.map((label, index) => (
          <button
            key={label}
            className={`rounded-full px-3 py-1 ${step === index + 1 ? "bg-green-600 text-white" : "bg-gray-100 text-gray-700"}`}
            onClick={() => index + 1 < step && setStep(index + 1)}
          >
            {index + 1}. {label}
          </button>
        ))}
      </div>

      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>Upload the yield file</CardTitle>
            <CardDescription>Use the template, or a Cambodia yield workbook. Each area needs at least 7 years of yields.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={downloadTemplate}>Download template</Button>
              <Input type="file" accept=".csv,.xlsx,.xls" onChange={(event) => onUpload(event.target.files?.[0])} />
            </div>
            {busy && <p className="text-sm text-gray-500">Reading file…</p>}
            {parsed && (
              <div className="space-y-3 text-sm">
                <p>{fileSummary}</p>
                <Button onClick={() => setStep(2)} className="bg-green-600 hover:bg-green-700">Continue</Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {step === 2 && parsed && (
        <Card>
          <CardHeader>
            <CardTitle>Choose the cover</CardTitle>
            <CardDescription>Pick the crop, season, {placeLabel.toLowerCase()}, and sum insured. You will choose the coverage after seeing the prices.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Crop">
                <Select value={crop} onValueChange={(value) => { setCrop(value); setUnits([]) }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{parsed.catalog.crops.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Season">
                <Select value={season} onValueChange={(value) => { setSeason(value); setUnits([]) }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{parsed.catalog.seasons.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {farmingSystems.length > 1 && (
                <Field label="Farming system">
                  <Select value={farmingSystem} onValueChange={(value) => { setFarmingSystem(value); setUnits([]) }}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{farmingSystems.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              )}
              <Field label={`Sum insured per ${details.areaUnit}`} help={TERM_HELP.sumInsured}>
                <Input value={sumInsured} onChange={(event) => setSumInsured(event.target.value)} />
              </Field>
            </div>
            <div>
              <Label>{placeLabel}</Label>
              <div className="mt-2 grid max-h-64 gap-2 overflow-auto md:grid-cols-3">
                {availableUnits.map((unit) => (
                  <label key={unit} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={units.includes(unit)}
                      onCheckedChange={(checked) =>
                        setUnits((current) => checked ? [...current, unit] : current.filter((item) => item !== unit))
                      }
                    />
                    {unit}
                  </label>
                ))}
              </div>
            </div>
            {hasZeroYield && (
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={zeroConfirmed} onCheckedChange={(checked) => setZeroConfirmed(Boolean(checked))} />
                Some years have a zero yield. Count those years as a total crop loss.
              </label>
            )}
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
              <Button className="bg-green-600 hover:bg-green-700" disabled={!units.length || busy || !(Number(sumInsured) > 0)} onClick={price}>
                {busy ? "Calculating…" : "See the price"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 3 && portfolio && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Price</CardTitle>
              <CardDescription>
                Click one or more premiums. Each selected {placeLabel.toLowerCase()} and coverage gets its own term sheet.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="overflow-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500">
                      <th className="py-2 pr-4">{placeLabel}</th>
                      <th className="px-2 py-2">70% coverage</th>
                      <th className="px-2 py-2">80% coverage</th>
                      <th className="px-2 py-2">90% coverage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {portfolio.units.map((unit) => {
                      const quotable = unit.options.some((item) => item.status === "priced")
                      return (
                        <tr key={unit.unit} className="border-t">
                          <td className="py-3 pr-4 align-middle">
                            <button
                              className="font-medium text-gray-900"
                              onClick={() => setPreviewUnit(unit.unit)}
                            >
                              {unit.unit}
                            </button>
                            {!quotable && <p className="text-xs text-amber-700">Cannot quote</p>}
                          </td>
                          {[0.7, 0.8, 0.9].map((level) => {
                            const option = unit.options.find((item) => item.coverage === level)
                            const selected = selectedQuotes.some((quote) => quote.unit === unit.unit && quote.coverage === level)
                            return (
                              <td key={level} className="px-2 py-2">
                                {option?.status === "priced" ? (
                                  <button
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => toggleQuote(unit.unit, level)}
                                    className={`w-full rounded-md border px-3 py-3 text-left ${
                                      selected
                                        ? "border-green-600 bg-green-50 font-semibold text-green-800"
                                        : "border-gray-200 bg-white hover:border-green-400"
                                    }`}
                                  >
                                    <span className="block">{details.currency} {formatYieldNumber(option.premium_per_area)}</span>
                                    <span className="block text-xs font-normal text-gray-500">
                                      {selected ? "Selected" : "Select"}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-gray-400">—</span>
                                )}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {selectedQuotes.length > 0 ? (
                <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
                  {selectedQuotes.length} term sheet{selectedQuotes.length === 1 ? "" : "s"} selected:{" "}
                  {selectedQuotes.map((quote) => `${quote.unit} ${formatYieldPercent(quote.coverage, 0)}`).join(", ")}
                </p>
              ) : (
                <p className="text-sm text-gray-600">No premium selected yet.</p>
              )}
              <Button variant="outline" onClick={exportAppendix}>Download calculation details</Button>
            </CardContent>
          </Card>

          {previewOption && (
            <ResultPanel
              unit={previewUnit}
              placeLabel={placeLabel}
              option={previewOption}
              currency={details.currency}
              areaUnit={details.areaUnit}
            />
          )}
          {selectedOptions.map(({ unit, option }) => (
            <ResultPanel
              key={`${unit}-${option.coverage}`}
              unit={unit}
              placeLabel={placeLabel}
              option={option}
              currency={details.currency}
              areaUnit={details.areaUnit}
            />
          ))}

          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setStep(2)}>Back</Button>
            <Button
              className="bg-green-600 hover:bg-green-700"
              disabled={!selectedOptions.length}
              onClick={() => setStep(4)}
            >
              Continue to term sheets
            </Button>
          </div>
        </div>
      )}

      {step === 4 && selectedOptions.length > 0 && portfolio && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Term sheet details</CardTitle>
              <CardDescription>
                Add the insurer and the dates. A separate term sheet is created for each selected area and coverage.
                {selectedOptions.length > 1 ? " Saved product names include the area and coverage." : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <Field label="Product name"><Input value={details.productName} onChange={(event) => setDetails({ ...details, productName: event.target.value })} /></Field>
              <Field label="Insurer"><Input value={details.insurer} onChange={(event) => setDetails({ ...details, insurer: event.target.value })} /></Field>
              <Field label="Sales cut-off"><Input type="date" value={details.salesCutoff} onChange={(event) => setDetails({ ...details, salesCutoff: event.target.value })} /></Field>
              <Field label="Coverage start"><Input type="date" value={details.coverageStart} onChange={(event) => setDetails({ ...details, coverageStart: event.target.value })} /></Field>
              <Field label="Coverage end"><Input type="date" value={details.coverageEnd} onChange={(event) => setDetails({ ...details, coverageEnd: event.target.value })} /></Field>
              <Field label="Expected settlement"><Input type="date" value={details.settlementDate} onChange={(event) => setDetails({ ...details, settlementDate: event.target.value })} /></Field>
            </CardContent>
          </Card>

          <div id="yield-term-sheet" className="space-y-6">
            {selectedOptions.map(({ unit, option }) => (
              <TermSheetPreview
                key={`${unit}-${option.coverage}`}
                details={{
                  ...details,
                  productName: selectedOptions.length === 1
                    ? details.productName
                    : `${details.productName || `${crop} ${season} yield cover`} ${unit} ${formatYieldPercent(option.coverage, 0)}`,
                }}
                crop={crop}
                season={season}
                unit={unit}
                placeLabel={placeLabel}
                option={option}
              />
            ))}
          </div>

          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => setStep(3)}>Back</Button>
            <Button variant="outline" onClick={() => downloadPdf(details.productName)}>Download PDF</Button>
            <Button variant="outline" onClick={() => window.print()}>Print</Button>
            <Button variant="outline" onClick={() => saveProduct("draft")}>Save as draft</Button>
            <Button className="bg-green-600 hover:bg-green-700" onClick={() => saveProduct("live")}>Save product</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Label>{label}</Label>
        {help && <HelpTip text={help} />}
      </div>
      {children}
    </div>
  )
}

function HelpTip({ text }: { text: string }) {
  return (
    <SimpleTooltip content={text}>
      <button type="button" className="inline-flex h-4 w-4 items-center justify-center rounded-full border text-[10px] text-gray-500" aria-label={text}>
        ?
      </button>
    </SimpleTooltip>
  )
}

function historyNote(option: YieldPriceOption): string | null {
  if (option.status !== "priced") return "Cannot quote, not enough yield history."
  if (option.minimum_rate_binding) return "This price uses the minimum rate because the yield history is limited."
  if (option.indicative || option.tier === "caution") return "This price is based on a limited yield history."
  return null
}

function ResultPanel({
  unit,
  placeLabel,
  option,
  currency,
  areaUnit,
}: {
  unit: string
  placeLabel: string
  option: YieldPriceOption
  currency: string
  areaUnit: string
}) {
  const note = historyNote(option)
  if (option.status !== "priced") {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-amber-800">{note}</CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{unit}</CardTitle>
        <CardDescription>
          {placeLabel} quote at {formatYieldPercent(option.coverage, 0)} coverage
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3 text-sm">
          <Metric label={`Premium per ${areaUnit}`} value={`${currency} ${formatYieldNumber(option.premium_per_area)}`} />
          <Metric label="Reference yield" value={formatYieldNumber(option.reference_yield)} help={TERM_HELP.reference} />
          <Metric label="Trigger yield" value={formatYieldNumber(option.trigger_yield)} help={TERM_HELP.trigger} />
        </div>
        {note && <p className="text-sm text-amber-700">{note}</p>}
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={option.yearly || []}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="year" />
              <YAxis />
              <Tooltip />
              <Line type="monotone" dataKey="adjusted_yield" name="Yield" stroke="#15803d" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}

function Metric({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-1 text-gray-500">
        <span>{label}</span>
        {help && <HelpTip text={help} />}
      </div>
      <p className="font-semibold text-gray-900">{value}</p>
    </div>
  )
}

function TermSheetPreview({
  details,
  crop,
  season,
  unit,
  placeLabel,
  option,
}: {
  details: TermsheetDetails
  crop: string
  season: string
  unit: string
  placeLabel: string
  option: YieldPriceOption
}) {
  const payoutRows = [1, 0.75, 0.5, 0.25, 0].map((fraction) => {
    const trigger = option.trigger_yield || 0
    const exitYield = option.exit_yield || 0
    const actual = exitYield + (trigger - exitYield) * fraction
    const loss = trigger === exitYield ? 0 : Math.min(1, Math.max(0, (trigger - actual) / (trigger - exitYield)))
    return { actual, loss, payout: loss * (option.sum_insured || 0) }
  })
  const note = historyNote(option)

  return (
    <div className="yield-term-sheet mx-auto max-w-4xl rounded-lg border bg-white p-8">
      <div className="mb-6 text-center">
        <h2 className="text-3xl font-bold">AREA YIELD INSURANCE</h2>
        <p className="text-xl text-gray-700">TERM SHEET</p>
        {note && option.status === "priced" && <p className="mt-2 text-amber-700">{note}</p>}
      </div>
      <div className="grid gap-6 md:grid-cols-2 text-sm">
        <Info label="Product" value={details.productName} />
        <Info label="Insurer" value={details.insurer || "To be confirmed"} />
        <Info label="Crop and season" value={`${crop}, ${season}`} />
        <Info label={placeLabel} value={unit} />
        <Info label="Sales cut-off" value={details.salesCutoff || "To be confirmed"} />
        <Info label="Coverage period" value={`${details.coverageStart || "—"} to ${details.coverageEnd || "—"}`} />
        <Info label="Expected settlement" value={details.settlementDate || "After the official yield is published"} />
        <Info label="Coverage" value={formatYieldPercent(option.coverage, 0)} help={TERM_HELP.coverage} />
        <Info label="Reference yield" value={formatYieldNumber(option.reference_yield)} help={TERM_HELP.reference} />
        <Info label="Trigger yield" value={formatYieldNumber(option.trigger_yield)} help={TERM_HELP.trigger} />
        <Info label="Exit yield" value={formatYieldNumber(option.exit_yield)} help={TERM_HELP.exit} />
        <Info label="Sum insured" value={`${details.currency} ${formatYieldNumber(option.sum_insured)} per ${details.areaUnit}`} help={TERM_HELP.sumInsured} />
        <Info label="Premium rate" value={formatYieldPercent(option.gross_premium_rate)} />
        <Info label="Premium" value={`${details.currency} ${formatYieldNumber(option.premium_per_area)} per ${details.areaUnit}`} />
      </div>
      <div className="mt-6 text-sm">
        <h3 className="mb-2 font-semibold">Payout</h3>
        <p>
          If the measured area yield is at or above the trigger yield, the payout is zero. If it is at or below the exit yield, the full sum insured is paid.
          Between those levels the payout rises as the yield falls.
        </p>
        <table className="mt-3 min-w-full">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="py-1">Actual yield</th>
              <th className="py-1">Payout rate</th>
              <th className="py-1">Payout</th>
            </tr>
          </thead>
          <tbody>
            {payoutRows.map((row) => (
              <tr key={row.actual} className="border-t">
                <td className="py-1">{formatYieldNumber(row.actual)}</td>
                <td className="py-1">{formatYieldPercent(row.loss)}</td>
                <td className="py-1">{details.currency} {formatYieldNumber(row.payout)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-6 space-y-2 text-sm">
        <p><span className="font-semibold">Covered perils. </span>{details.coveredPerils}</p>
        <p><span className="font-semibold">Exclusions. </span>{details.exclusions}</p>
        <p><span className="font-semibold">Missing data. </span>{details.fallback}</p>
        <p><span className="font-semibold">Basis risk. </span>Every insured farmer in the area receives the same payout rate. A farm can lose yield while the area average stays above the trigger yield, and the reverse can also happen.</p>
      </div>
    </div>
  )
}

function Info({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <div className="flex justify-between gap-4 border-b py-1">
      <span className="flex items-center gap-1 text-gray-600">
        {label}
        {help && <HelpTip text={help} />}
      </span>
      <span className="text-right font-medium">{value}</span>
    </div>
  )
}

function downloadPdf(productName: string) {
  const element = document.getElementById("yield-term-sheet")
  if (!element) return
  const options = {
    margin: 0.6,
    filename: `${(productName || "yield_product").replace(/\s+/g, "_")}_term_sheet.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: "in", format: "a4", orientation: "portrait" },
  }
  // @ts-expect-error html2pdf.js has no bundled types
  import("html2pdf.js").then((module) => {
    module.default().set(options).from(element).save()
  })
}
