export function hasControlCharacters(value: string): boolean {
  return [...value].some(character => { const code = character.codePointAt(0)!; return code < 32 || (code >= 127 && code <= 159) })
}
export function validPassword(value: string): boolean {
  return value.length >= 6 && new TextEncoder().encode(value).length <= 72 && !!value.trim() && !hasControlCharacters(value)
}

export const passwordLengthMessage = (minimum: 6 | 12 = 6) =>
  `비밀번호는 ${minimum}자 이상, UTF-8 72바이트 이하여야 합니다. 공백만 입력하거나 제어문자를 사용할 수 없습니다.`
