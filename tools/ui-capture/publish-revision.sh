# shellcheck shell=bash
latest_main() {
  local ref
  ref=$(git ls-remote --exit-code origin refs/heads/main) || return 1
  [[ ${ref%%$'\t'*} == "$CAPTURE_SHA" ]]
}
