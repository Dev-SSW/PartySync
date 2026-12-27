latest_main() {
  local ref
  ref=$(git ls-remote --exit-code origin refs/heads/main)
  [[ ${ref%%$'\t'*} == "$CAPTURE_SHA" ]]
}
