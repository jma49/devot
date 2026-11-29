export type Signature = { params: string[]; returns: string }

function paramTypes(params: string): string[] {
  return params
    .split(',')
    .map((param) => param.trim())
    .filter(Boolean)
    .map((param) => param.slice(param.indexOf(':') + 1).trim())
}

/** The `@_cdecl` functions of a Swift source; a function without a return type returns `Void`. */
export function parseSwiftExports(source: string): Map<string, Signature> {
  const pattern = /@_cdecl\("(\w+)"\)\s*public func \w+\(([^)]*)\)(?:\s*->\s*(\w+))?/g
  return new Map(
    [...source.matchAll(pattern)].map(([, name, params, returns]) => [
      name!,
      { params: paramTypes(params!), returns: returns ?? 'Void' },
    ]),
  )
}

/** The functions of the first `unsafe extern "C"` block of a Rust source; a function without a return type returns `()`. */
export function parseRustExterns(source: string): Map<string, Signature> {
  const block = /unsafe extern "C" \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? ''
  const pattern = /fn (\w+)\(([^)]*)\)(?:\s*->\s*(\w+))?;/g
  return new Map(
    [...block.matchAll(pattern)].map(([, name, params, returns]) => [
      name!,
      { params: paramTypes(params!), returns: returns ?? '()' },
    ]),
  )
}
