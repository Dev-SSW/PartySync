export function hasControlCharacters(value: string): boolean {
  return [...value].some(character => { const code = character.codePointAt(0)!; return code < 32 || (code >= 127 && code <= 159) })
}
export function validPassword(value: string): boolean {
  return value.length >= 12 && new TextEncoder().encode(value).length <= 72 && !!value.trim() && !hasControlCharacters(value)
}
