"use client"

import { useMemo, useState, type ReactNode } from "react"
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
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  DEFAULT_ASSUMPTIONS,
  ParsedYieldFile,
  TermsheetDetails,
  YieldAssumptions,
  YieldPortfolio,
  YieldPriceOption,
} from "./types"

const STEPS = ["Yield data", "Review series", "Cover and price", "Results", "Term sheet"]

export default function YieldInsuranceWizard() {
  const router = useRouter()
  const createProduct = useCreateProduct()
  const [step, setStep] = useState(1)
  const [parsed, setParsed] = useState<ParsedYieldFile | null>(null)
  const [crop, setCrop] = useState("")
  const [season, setSeason] = useState("")
  const [farmingSystem, setFarmingSystem] = useState("")
  const [yieldBasis, setYieldBasis] = useState("harvested")
  const [units, setUnits] = useState<string[]>([])
  const [parentUnit, setParentUnit] = useState("")
  const [sumInsured, setSumInsured] = useState("500")
  const [agreedPrice, setAgreedPrice] = useState("")
  const [exitLevel, setExitLevel] = useState("0")
  const [customCoverage, setCustomCoverage] = useState("")
  const [premiumCap, setPremiumCap] = useState("")
  const [subsidyRate, setSubsidyRate] = useState("0")
  const [taxRate, setTaxRate] = useState("0")
  const [zeroConfirmed, setZeroConfirmed] = useState(false)
  const [preset, setPreset] = useState<"standard" | "burn_cost_only">("standard")
  const [assumptions, setAssumptions] = useState<YieldAssumptions>(DEFAULT_ASSUMPTIONS)
  const [portfolio, setPortfolio] = useState<YieldPortfolio | null>(null)
  const [selectedUnit, setSelectedUnit] = useState("")
  const [selectedCoverage, setSelectedCoverage] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [details, setDetails] = useState<TermsheetDetails>({
    productName: "",
    insurer: "",
    unitLevel: "Province",
    salesCutoff: "",
    coverageStart: "",
    coverageEnd: "",
    settlementDate: "",
    measurementMethod: "Official statistics",
    fallback: "If the official yield is unavailable, settlement uses the agreed fallback measurement named in the policy.",
    currency: "USD",
    areaUnit: "ha",
    coveredPerils: "Any cause that reduces the insurance unit's average yield, including drought, flood, pest, and disease.",
    exclusions: "Losses caused by war, nuclear events, or failure to follow the agreed measurement rules.",
    notes: "",
  })

  const availableUnits = useMemo(() => {
    if (!parsed) return []
    return Array.from(
      new Set(
        parsed.observations
          .filter((row) => (!crop || row.crop === crop) && (!season || row.season === season))
          .map((row) => row.unit)
      )
    ).sort()
  }, [parsed, crop, season])

  const selectedOption = useMemo(() => {
    const unit = portfolio?.units.find((item) => item.unit === selectedUnit)
    return unit?.options.find((item) => item.coverage === selectedCoverage) || null
  }, [portfolio, selectedUnit, selectedCoverage])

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
      setParsed(data)
      setCrop(data.catalog.crops[0] || "")
      setSeason(data.catalog.seasons[0] || "")
      setFarmingSystem(data.catalog.farming_systems[0] || "")
      setUnits(data.catalog.units.filter((unit) => unit !== "Cambodia").slice(0, 8))
      setParentUnit(data.catalog.units.includes("Cambodia") ? "Cambodia" : "")
      if (data.catalog.planted_basis_available) setYieldBasis("planted")
      toast.success(`Loaded ${data.catalog.row_count} yield records`)
    } catch (error: any) {
      toast.error(error?.response?.data?.detail || "Could not read the yield file")
    } finally {
      setBusy(false)
    }
  }

  const price = async () => {
    if (!parsed) return
    const coverages = [0.7, 0.8, 0.9]
    if (customCoverage) {
      const custom = Number(customCoverage) / 100
      if (custom > 0 && custom <= 1 && !coverages.includes(custom)) coverages.push(custom)
    }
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
        coverage_levels: coverages.sort((a, b) => a - b),
        exit_level: Number(exitLevel) || 0,
        sum_insured: Number(sumInsured) || 0,
        agreed_price: agreedPrice ? Number(agreedPrice) : null,
        premium_cap_rate: premiumCap ? Number(premiumCap) / 100 : null,
        subsidy_rate: Number(subsidyRate) / 100 || 0,
        tax_rate: Number(taxRate) / 100 || 0,
        zero_confirmed: zeroConfirmed,
        assumptions,
        preset: preset === "burn_cost_only" ? "burn_cost_only" : null,
      })
      const data = response.data as YieldPortfolio
      setPortfolio(data)
      const first = data.units[0]
      setSelectedUnit(first?.unit || "")
      setSelectedCoverage(first?.suggested_coverage || first?.options.find((item) => item.status === "priced")?.coverage || null)
      setDetails((current) => ({
        ...current,
        productName: current.productName || `${crop} area yield cover`,
      }))
      setStep(4)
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
    link.download = "yield_pricing_appendix.xlsx"
    link.click()
    URL.revokeObjectURL(url)
  }

  const saveProduct = async (status: "draft" | "live") => {
    if (!selectedOption || selectedOption.status !== "priced" || !portfolio) {
      toast.error("Select a priced coverage before saving")
      return
    }
    const productData = mapYieldToProduct({
      details,
      crop,
      season,
      farmingSystem,
      unit: selectedUnit,
      yieldBasis,
      option: selectedOption,
      portfolio,
      status,
    })
    const errors = validateProductData(productData)
    if (errors.length) {
      toast.error(errors[0])
      return
    }
    try {
      await createProduct.mutateAsync(productData)
      router.push("/protected/operations-dashboard/products")
    } catch {
      toast.error("Could not save the product")
    }
  }

  return (
    <div className="p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Yield Insurance</h1>
        <p className="text-gray-600">Price area-yield cover and prepare a term sheet.</p>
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
            <CardTitle>Upload yield history</CardTitle>
            <CardDescription>
              Use the template, or upload a Cambodia source-record workbook. Pricing needs at least 7 observed years.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={downloadTemplate}>Download template</Button>
              <Input type="file" accept=".csv,.xlsx,.xls" onChange={(event) => onUpload(event.target.files?.[0])} />
            </div>
            {busy && <p className="text-sm text-gray-500">Reading file…</p>}
            {parsed && (
              <div className="space-y-2 text-sm">
                <p>{parsed.catalog.row_count} records from {parsed.catalog.year_min} to {parsed.catalog.year_max}.</p>
                {parsed.warnings.slice(0, 6).map((warning) => (
                  <p key={warning} className="text-amber-700">{warning}</p>
                ))}
                <Button onClick={() => setStep(2)} className="bg-green-600 hover:bg-green-700">Continue</Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {step === 2 && parsed && (
        <Card>
          <CardHeader>
            <CardTitle>Choose the series to price</CardTitle>
            <CardDescription>Each insurance unit is priced separately. Peer units are used when enough series are available.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Crop">
                <Select value={crop} onValueChange={setCrop}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{parsed.catalog.crops.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Season">
                <Select value={season} onValueChange={setSeason}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{parsed.catalog.seasons.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Farming system">
                <Select value={farmingSystem} onValueChange={setFarmingSystem}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{parsed.catalog.farming_systems.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Yield basis">
                <Select value={yieldBasis} onValueChange={setYieldBasis}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="harvested">Harvested area</SelectItem>
                    <SelectItem value="planted">Planted area</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Parent unit for the shared trend">
                <Input value={parentUnit} onChange={(event) => setParentUnit(event.target.value)} placeholder="Optional, for example Cambodia" />
              </Field>
            </div>
            <div>
              <Label>Insurance units</Label>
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
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={zeroConfirmed} onCheckedChange={(checked) => setZeroConfirmed(Boolean(checked))} />
              Treat confirmed zero yields as total losses
            </label>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
              <Button className="bg-green-600 hover:bg-green-700" disabled={!units.length} onClick={() => setStep(3)}>Continue</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>Cover and pricing assumptions</CardTitle>
            <CardDescription>70%, 80%, and 90% are priced together. Loadings stay on the internal appendix.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Sum insured per area unit">
                <Input value={sumInsured} onChange={(event) => setSumInsured(event.target.value)} />
              </Field>
              <Field label="Agreed price, if sum insured is yield times price">
                <Input value={agreedPrice} onChange={(event) => setAgreedPrice(event.target.value)} placeholder="Optional" />
              </Field>
              <Field label="Exit level, percent of reference yield">
                <Input value={exitLevel} onChange={(event) => setExitLevel(event.target.value)} />
              </Field>
              <Field label="Extra coverage, percent">
                <Input value={customCoverage} onChange={(event) => setCustomCoverage(event.target.value)} placeholder="Optional" />
              </Field>
              <Field label="Premium cap, percent of sum insured">
                <Input value={premiumCap} onChange={(event) => setPremiumCap(event.target.value)} placeholder="Optional" />
              </Field>
              <Field label="Pricing preset">
                <Select value={preset} onValueChange={(value) => setPreset(value as "standard" | "burn_cost_only")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="standard">Standard actuarial rate</SelectItem>
                    <SelectItem value="burn_cost_only">Burn cost only</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Subsidy, percent">
                <Input value={subsidyRate} onChange={(event) => setSubsidyRate(event.target.value)} />
              </Field>
              <Field label="Tax, percent">
                <Input value={taxRate} onChange={(event) => setTaxRate(event.target.value)} />
              </Field>
              <Field label="Reference yield">
                <Select
                  value={assumptions.reference_method}
                  onValueChange={(value) => setAssumptions({ ...assumptions, reference_method: value as YieldAssumptions["reference_method"] })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mean">Mean of adjusted yields</SelectItem>
                    <SelectItem value="last_5">Last 5 years</SelectItem>
                    <SelectItem value="five_year_ex_minmax">Last 5 years, excluding high and low</SelectItem>
                    <SelectItem value="best_5_of_7">Best 5 of last 7</SelectItem>
                    <SelectItem value="manual">Manual</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {assumptions.reference_method === "manual" && (
                <Field label="Manual reference yield">
                  <Input
                    value={assumptions.manual_reference_yield ?? ""}
                    onChange={(event) => setAssumptions({ ...assumptions, manual_reference_yield: Number(event.target.value) })}
                  />
                </Field>
              )}
              <Field label="Share of positive trend removed">
                <Input
                  value={assumptions.trend_fraction}
                  onChange={(event) => setAssumptions({ ...assumptions, trend_fraction: Number(event.target.value) })}
                />
              </Field>
              <Field label="Minimum technical rate">
                <Input
                  value={assumptions.minimum_rate}
                  onChange={(event) => setAssumptions({ ...assumptions, minimum_rate: Number(event.target.value) })}
                />
              </Field>
              <Field label="Catastrophe load">
                <Input
                  value={assumptions.catastrophe_load}
                  onChange={(event) => setAssumptions({ ...assumptions, catastrophe_load: Number(event.target.value) })}
                />
              </Field>
              <Field label="Measurement load">
                <Input
                  value={assumptions.measurement_load}
                  onChange={(event) => setAssumptions({ ...assumptions, measurement_load: Number(event.target.value) })}
                />
              </Field>
              <Field label="Admin loading">
                <Input
                  value={assumptions.admin_loading}
                  onChange={(event) => setAssumptions({ ...assumptions, admin_loading: Number(event.target.value) })}
                />
              </Field>
              <Field label="Profit loading">
                <Input
                  value={assumptions.profit_loading}
                  onChange={(event) => setAssumptions({ ...assumptions, profit_loading: Number(event.target.value) })}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={assumptions.detrend}
                onCheckedChange={(checked) => setAssumptions({ ...assumptions, detrend: Boolean(checked) })}
              />
              Remove a significant yield trend before pricing
            </label>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setStep(2)}>Back</Button>
              <Button className="bg-green-600 hover:bg-green-700" disabled={busy} onClick={price}>
                {busy ? "Pricing…" : "Calculate premiums"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 4 && portfolio && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Coverage comparison</CardTitle>
              <CardDescription>Select a unit and a coverage level to continue to the term sheet.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="overflow-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500">
                      <th className="py-2 pr-4">Unit</th>
                      <th className="py-2 pr-4">Suggested</th>
                      <th className="py-2 pr-4">70%</th>
                      <th className="py-2 pr-4">80%</th>
                      <th className="py-2 pr-4">90%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {portfolio.units.map((unit) => (
                      <tr key={unit.unit} className="border-t">
                        <td className="py-2 pr-4">
                          <button className="font-medium text-green-700" onClick={() => { setSelectedUnit(unit.unit); setSelectedCoverage(unit.suggested_coverage) }}>
                            {unit.unit}
                          </button>
                        </td>
                        <td className="py-2 pr-4">{unit.suggested_coverage ? formatYieldPercent(unit.suggested_coverage, 0) : "—"}</td>
                        {[0.7, 0.8, 0.9].map((coverage) => {
                          const option = unit.options.find((item) => item.coverage === coverage)
                          return (
                            <td key={coverage} className="py-2 pr-4">
                              {option?.status === "priced" ? (
                                <button onClick={() => { setSelectedUnit(unit.unit); setSelectedCoverage(coverage) }}>
                                  {formatYieldPercent(option.gross_premium_rate)}
                                </button>
                              ) : "Not priced"}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {portfolio.units.some((unit) => unit.options.some((option) => option.minimum_rate_binding)) && (
                <p className="text-sm text-amber-700">
                  Some rates sit on the minimum technical rate, so a higher coverage can show the same premium. The actuarial appendix lists the unrounded build-up.
                </p>
              )}
              <Button variant="outline" onClick={exportAppendix}>Download actuarial appendix</Button>
            </CardContent>
          </Card>

          {selectedOption && <ResultPanel unit={selectedUnit} option={selectedOption} currency={details.currency} areaUnit={details.areaUnit} />}

          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setStep(3)}>Back</Button>
            <Button
              className="bg-green-600 hover:bg-green-700"
              disabled={!selectedOption || selectedOption.status !== "priced"}
              onClick={() => setStep(5)}
            >
              Continue to term sheet
            </Button>
          </div>
        </div>
      )}

      {step === 5 && selectedOption && portfolio && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Term sheet details</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <Field label="Product name"><Input value={details.productName} onChange={(event) => setDetails({ ...details, productName: event.target.value })} /></Field>
              <Field label="Insurer"><Input value={details.insurer} onChange={(event) => setDetails({ ...details, insurer: event.target.value })} /></Field>
              <Field label="Insurance unit level"><Input value={details.unitLevel} onChange={(event) => setDetails({ ...details, unitLevel: event.target.value })} /></Field>
              <Field label="Sales cut-off"><Input type="date" value={details.salesCutoff} onChange={(event) => setDetails({ ...details, salesCutoff: event.target.value })} /></Field>
              <Field label="Coverage start"><Input type="date" value={details.coverageStart} onChange={(event) => setDetails({ ...details, coverageStart: event.target.value })} /></Field>
              <Field label="Coverage end"><Input type="date" value={details.coverageEnd} onChange={(event) => setDetails({ ...details, coverageEnd: event.target.value })} /></Field>
              <Field label="Expected settlement"><Input type="date" value={details.settlementDate} onChange={(event) => setDetails({ ...details, settlementDate: event.target.value })} /></Field>
              <Field label="Measurement method"><Input value={details.measurementMethod} onChange={(event) => setDetails({ ...details, measurementMethod: event.target.value })} /></Field>
              <Field label="Currency"><Input value={details.currency} onChange={(event) => setDetails({ ...details, currency: event.target.value })} /></Field>
              <Field label="Area unit"><Input value={details.areaUnit} onChange={(event) => setDetails({ ...details, areaUnit: event.target.value })} /></Field>
              <div className="md:col-span-2"><Field label="Missing-data fallback"><Textarea value={details.fallback} onChange={(event) => setDetails({ ...details, fallback: event.target.value })} /></Field></div>
              <div className="md:col-span-2"><Field label="Covered perils"><Textarea value={details.coveredPerils} onChange={(event) => setDetails({ ...details, coveredPerils: event.target.value })} /></Field></div>
              <div className="md:col-span-2"><Field label="Exclusions"><Textarea value={details.exclusions} onChange={(event) => setDetails({ ...details, exclusions: event.target.value })} /></Field></div>
            </CardContent>
          </Card>

          <TermSheetPreview
            details={details}
            crop={crop}
            season={season}
            farmingSystem={farmingSystem}
            unit={selectedUnit}
            yieldBasis={yieldBasis}
            option={selectedOption}
          />

          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => setStep(4)}>Back</Button>
            <Button variant="outline" onClick={() => downloadPdf(details.productName)}>Download PDF</Button>
            <Button variant="outline" onClick={() => window.print()}>Print</Button>
            <Button variant="outline" onClick={() => saveProduct("draft")}>Save as draft</Button>
            <Button className="bg-green-600 hover:bg-green-700" onClick={() => saveProduct("live")}>Finalize product</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      {children}
    </div>
  )
}

function ResultPanel({ unit, option, currency, areaUnit }: { unit: string; option: YieldPriceOption; currency: string; areaUnit: string }) {
  if (option.status !== "priced") {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-amber-800">
          {(option.warnings || ["This series cannot be priced yet."]).join(" ")}
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {unit} at {formatYieldPercent(option.coverage, 0)}
          {option.indicative && <Badge variant="outline">Indicative</Badge>}
          {option.tier === "caution" && <Badge variant="outline">Use with caution</Badge>}
          {option.minimum_rate_binding && <Badge variant="outline">Minimum rate</Badge>}
        </CardTitle>
        <CardDescription>
          Reference yield {formatYieldNumber(option.reference_yield)} · trigger {formatYieldNumber(option.trigger_yield)} · {option.n} years
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-4 text-sm">
          <Metric label="Gross premium rate" value={formatYieldPercent(option.gross_premium_rate)} />
          <Metric label={`Premium per ${areaUnit}`} value={`${currency} ${formatYieldNumber(option.premium_per_area)}`} />
          <Metric label="Pure premium" value={formatYieldPercent(option.pure_premium)} />
          <Metric label="Burn cost" value={formatYieldPercent(option.burn_cost)} />
          <Metric label="Modeled loss" value={formatYieldPercent(option.modeled_loss)} />
          <Metric label="Expected loss ratio" value={formatYieldPercent(option.expected_loss_ratio)} />
          <Metric label="Payout frequency" value={formatYieldPercent(option.payout_frequency)} />
          <Metric label="1-in-100 loss" value={formatYieldPercent(option.pml)} />
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={option.yearly || []}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="year" />
              <YAxis />
              <Tooltip />
              <Line type="monotone" dataKey="raw_yield" name="Raw yield" stroke="#94a3b8" dot={false} />
              <Line type="monotone" dataKey="adjusted_yield" name="Adjusted yield" stroke="#15803d" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="overflow-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-1 pr-3">Year</th>
                <th className="py-1 pr-3">Raw</th>
                <th className="py-1 pr-3">Adjusted</th>
                <th className="py-1 pr-3">Loss</th>
                <th className="py-1 pr-3">Payout</th>
              </tr>
            </thead>
            <tbody>
              {(option.yearly || []).map((row) => (
                <tr key={row.year} className="border-t">
                  <td className="py-1 pr-3">{row.year}</td>
                  <td className="py-1 pr-3">{formatYieldNumber(row.raw_yield)}</td>
                  <td className="py-1 pr-3">{formatYieldNumber(row.adjusted_yield)}</td>
                  <td className="py-1 pr-3">{formatYieldPercent(row.loss_rate)}</td>
                  <td className="py-1 pr-3">{formatYieldNumber(row.payout)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(option.warnings || []).map((warning) => (
          <p key={warning} className="text-sm text-amber-700">{warning}</p>
        ))}
      </CardContent>
    </Card>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-gray-500">{label}</p>
      <p className="font-semibold text-gray-900">{value}</p>
    </div>
  )
}

function TermSheetPreview({
  details,
  crop,
  season,
  farmingSystem,
  unit,
  yieldBasis,
  option,
}: {
  details: TermsheetDetails
  crop: string
  season: string
  farmingSystem: string
  unit: string
  yieldBasis: string
  option: YieldPriceOption
}) {
  const payoutRows = [1, 0.75, 0.5, 0.25, 0].map((fraction) => {
    const trigger = option.trigger_yield || 0
    const exitYield = option.exit_yield || 0
    const actual = exitYield + (trigger - exitYield) * fraction
    const loss = trigger === exitYield ? 0 : Math.min(1, Math.max(0, (trigger - actual) / (trigger - exitYield)))
    return { actual, loss, payout: loss * (option.sum_insured || 0) }
  })

  return (
    <div id="yield-term-sheet" className="mx-auto max-w-4xl rounded-lg border bg-white p-8">
      <div className="mb-6 text-center">
        <h2 className="text-3xl font-bold">AREA YIELD INSURANCE</h2>
        <p className="text-xl text-gray-700">TERM SHEET</p>
        {option.indicative && <p className="mt-2 font-semibold text-amber-700">Indicative — not a binding quote</p>}
        {option.tier === "caution" && <p className="mt-2 font-semibold text-amber-700">Priced from 10 to 14 years of history. Use with caution.</p>}
      </div>
      <div className="grid gap-6 md:grid-cols-2 text-sm">
        <Info label="Product" value={details.productName} />
        <Info label="Insurer" value={details.insurer || "To be confirmed"} />
        <Info label="Crop and season" value={`${crop}, ${season}`} />
        <Info label="Farming system" value={farmingSystem || "All producers"} />
        <Info label="Insurance unit" value={`${unit} (${details.unitLevel})`} />
        <Info label="Yield basis" value={yieldBasis === "planted" ? "Production per planted area" : "Yield per harvested area"} />
        <Info label="Sales cut-off" value={details.salesCutoff || "To be confirmed"} />
        <Info label="Coverage period" value={`${details.coverageStart || "—"} to ${details.coverageEnd || "—"}`} />
        <Info label="Expected settlement" value={details.settlementDate || "After the official yield is published"} />
        <Info label="Measurement" value={details.measurementMethod} />
        <Info label="Reference yield" value={formatYieldNumber(option.reference_yield)} />
        <Info label="Reference method" value={option.reference_method || "mean"} />
        <Info label="Coverage" value={formatYieldPercent(option.coverage, 0)} />
        <Info label="Trigger yield" value={formatYieldNumber(option.trigger_yield)} />
        <Info label="Exit yield" value={formatYieldNumber(option.exit_yield)} />
        <Info label="Sum insured" value={`${details.currency} ${formatYieldNumber(option.sum_insured)} per ${details.areaUnit}`} />
        <Info label="Premium rate" value={formatYieldPercent(option.gross_premium_rate)} />
        <Info label="Premium" value={`${details.currency} ${formatYieldNumber(option.premium_per_area)} per ${details.areaUnit}`} />
      </div>
      <div className="mt-6 text-sm">
        <h3 className="mb-2 font-semibold">Payout</h3>
        <p>
          If the measured area yield is at or above the trigger, the payout is zero. If it is at or below the exit yield, the full sum insured is paid.
          Between those levels the payout rate is (trigger − actual yield) / (trigger − exit yield).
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
        <p><span className="font-semibold">Basis risk. </span>Every insured farmer in the unit receives the same payout rate. A farm can lose yield while the unit average stays above the trigger, and the reverse can also happen.</p>
        {details.notes && <p>{details.notes}</p>}
      </div>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b py-1">
      <span className="text-gray-600">{label}</span>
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
