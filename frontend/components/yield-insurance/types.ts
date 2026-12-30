export interface YieldObservation {
  country?: string
  unit: string
  parent_unit?: string
  crop: string
  season: string
  farming_system?: string
  year: number
  yield: number | null
  yield_unit?: string
  planted_area?: number | null
  harvested_area?: number | null
  production?: number | null
  source?: string
}

export interface YieldCatalog {
  crops: string[]
  seasons: string[]
  units: string[]
  farming_systems: string[]
  year_min: number
  year_max: number
  row_count: number
  planted_basis_available: boolean
}

export interface ParsedYieldFile {
  source_format: string
  observations: YieldObservation[]
  warnings: string[]
  catalog: YieldCatalog
}

export interface YieldAssumptions {
  burn_weight: number
  detrend: boolean
  trend_form: "multiplicative" | "additive"
  trend_fraction: number
  reference_method: "mean" | "last_5" | "five_year_ex_minmax" | "best_5_of_7" | "manual"
  manual_reference_yield: number | null
  distribution: "normal" | "kernel"
  uncertainty_factor: number
  capital_cost: number
  catastrophe_load: number
  measurement_load: number
  addon_load: number
  minimum_rate: number
  admin_loading: number
  profit_loading: number
}

export interface YieldYearRow {
  year: number
  raw_yield: number
  adjusted_yield: number
  loss_rate: number
  payout: number
}

export interface YieldPriceOption {
  status: string
  tier?: string
  priceable?: boolean
  indicative?: boolean
  warnings?: string[]
  n?: number
  coverage?: number
  exit_level?: number
  sum_insured?: number
  expected_yield?: number
  reference_yield?: number
  reference_method?: string
  trigger_yield?: number
  exit_yield?: number
  trend?: {
    source: string
    form: string
    slope: number
    p_value: number
    significant: boolean
    fraction_removed: number
    applied: boolean
  }
  raw_burn_cost?: number
  burn_cost?: number
  modeled_loss?: number
  pure_premium?: number
  uncertainty_load?: number
  capital_load?: number
  other_loads?: number
  technical_premium?: number
  minimum_rate_binding?: boolean
  gross_premium_rate?: number
  premium_per_area?: number
  farmer_premium?: number
  subsidy_amount?: number
  tax_amount?: number
  expected_loss_ratio?: number | null
  payout_frequency?: number
  worst_historical_loss?: number
  pml?: number
  loading_multiple?: number | null
  credibility?: number
  volatility_cv?: number
  review_flags?: string[]
  yearly?: YieldYearRow[]
}

export interface YieldUnitResult {
  unit: string
  suggested_coverage: number | null
  options: YieldPriceOption[]
}

export interface YieldPortfolio {
  engine_version: string
  crop: string | null
  season: string | null
  farming_system: string | null
  yield_basis: string
  assumptions: YieldAssumptions
  units: YieldUnitResult[]
}

export interface TermsheetDetails {
  productName: string
  insurer: string
  unitLevel: string
  salesCutoff: string
  coverageStart: string
  coverageEnd: string
  settlementDate: string
  measurementMethod: string
  fallback: string
  currency: string
  areaUnit: string
  coveredPerils: string
  exclusions: string
  notes: string
}

export const DEFAULT_ASSUMPTIONS: YieldAssumptions = {
  burn_weight: 0.5,
  detrend: true,
  trend_form: "multiplicative",
  trend_fraction: 0.75,
  reference_method: "mean",
  manual_reference_yield: null,
  distribution: "normal",
  uncertainty_factor: 0.25,
  capital_cost: 0.06,
  catastrophe_load: 0,
  measurement_load: 0,
  addon_load: 0,
  minimum_rate: 0.01,
  admin_loading: 0.15,
  profit_loading: 0.15,
}
