export function isAreaYieldProduct(product: { triggers?: any; data_type?: string[] } | null | undefined): boolean {
  if (!product) return false
  if (product.triggers?.productType === "area_yield") return true
  return Array.isArray(product.data_type) && product.data_type.includes("yield")
}

export function formatYieldNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || Number.isNaN(Number(value))) return "—"
  return Number(value).toFixed(digits)
}

export function formatYieldPercent(value: number | null | undefined, digits = 2): string {
  if (value == null || Number.isNaN(Number(value))) return "—"
  return `${(Number(value) * 100).toFixed(digits)}%`
}
