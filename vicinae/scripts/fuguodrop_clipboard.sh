#!/usr/bin/env bash
# @vicinae.schemaVersion 1
# @vicinae.title 📋 fuguodrop に送信
# @vicinae.mode compact
# @vicinae.icon 📋
# @vicinae.keywords ["クリップボード", "fuguodrop", "アップロード"]
# @vicinae.description クリップボードの内容を fuguodrop に送ります

set -euo pipefail

base_url="${FUGUODROP_URL:-http://192.168.68.16:8080}"
base_url="${base_url%/}"

fail() {
  printf '%s\n' "$1"
  exit 1
}

tmp_dir="$(mktemp -d)" || fail "一時ディレクトリを作成できません"
trap 'rm -rf "$tmp_dir"' EXIT

mime_type_for() {
  case "${1,,}" in
    *.png) echo "image/png" ;;
    *.jpg|*.jpeg) echo "image/jpeg" ;;
    *.gif) echo "image/gif" ;;
    *.webp) echo "image/webp" ;;
    *.svg) echo "image/svg+xml" ;;
    *.pdf) echo "application/pdf" ;;
    *.txt) echo "text/plain" ;;
    *.md) echo "text/markdown" ;;
    *.csv) echo "text/csv" ;;
    *.json) echo "application/json" ;;
    *.xml) echo "application/xml" ;;
    *.yaml|*.yml) echo "application/yaml" ;;
    *.zip) echo "application/zip" ;;
    *.tar) echo "application/x-tar" ;;
    *.gz) echo "application/gzip" ;;
    *.mp3) echo "audio/mpeg" ;;
    *.ogg) echo "audio/ogg" ;;
    *.wav) echo "audio/wav" ;;
    *.flac) echo "audio/flac" ;;
    *.mp4) echo "video/mp4" ;;
    *.webm) echo "video/webm" ;;
    *) echo "application/octet-stream" ;;
  esac
}

clipboard_type() {
  local wanted="$1"
  local types="$2"
  local type
  while IFS= read -r type; do
    if [[ "$type" == "$wanted" || "$type" == "$wanted;"* ]]; then
      echo "$type"
      return 0
    fi
  done <<< "$types"
  return 1
}

read_clipboard_to() {
  local type="$1"
  local destination="$2"
  local status=0
  timeout 5 wl-paste --no-newline -t "$type" > "$destination" 2>/dev/null || status=$?
  if [[ "$status" -eq 124 ]]; then
    fail "クリップボードの読み取りがタイムアウトしました"
  fi
  if [[ "$status" -ne 0 ]]; then
    fail "クリップボードを読み取れません"
  fi
}

uri_to_path() {
  local uri="$1"
  local rest="${uri#file://}"
  local host=""
  if [[ "$rest" != /* ]]; then
    if [[ "$rest" == */* ]]; then
      host="${rest%%/*}"
      rest="/${rest#*/}"
    else
      host="$rest"
      rest="/"
    fi
  fi
  if [[ -n "$host" && "$host" != "localhost" ]]; then
    fail "リモートの file:// は送れません: $uri"
  fi

  local out=""
  local index=0
  local char hex byte
  while [[ "$index" -lt "${#rest}" ]]; do
    char="${rest:index:1}"
    if [[ "$char" == "%" ]]; then
      hex="${rest:index+1:2}"
      if [[ ! "$hex" =~ ^[0-9A-Fa-f]{2}$ ]]; then
        fail "不正なパーセントエンコーディングです: $uri"
      fi
      if [[ "$hex" == "00" ]]; then
        fail "パスに NUL は使えません: $uri"
      fi
      printf -v byte '%b' "\\x$hex"
      out+="$byte"
      index=$((index + 3))
    else
      out+="$char"
      index=$((index + 1))
    fi
  done
  decoded_path="$out"
}

handle_response() {
  local code="$1"
  local label="$2"
  local body_path="$3"
  if [[ "$code" == 2* ]]; then
    return 0
  fi
  if [[ "$code" == "413" ]]; then
    fail "大きすぎて fuguodrop に送れません: $label"
  fi
  local reason
  reason="$(jq -r '.error // empty' "$body_path" 2>/dev/null || true)"
  if [[ -n "$reason" ]]; then
    fail "fuguodrop がエラーを返しました (HTTP $code): $reason"
  fi
  fail "fuguodrop がエラーを返しました (HTTP $code)"
}

curl_failure() {
  if [[ "$1" == "28" ]]; then
    fail "fuguodrop から応答がありません: $base_url"
  fi
  fail "fuguodrop に接続できません: $base_url"
}

send_text() {
  local path="$1"
  local text_message_max_characters=400
  local character_count payload code
  character_count="$(jq -Rs 'length' < "$path")" || fail "テキストの文字数を数えられません"
  if (( character_count > text_message_max_characters )); then
    send_file "$path" "clipboard-$(date +%Y%m%d-%H%M%S).txt" "text/plain"
    echo "fuguodrop にテキストをファイルとして送信しました"
    return
  fi
  payload="$(jq -Rs '{text:.}' < "$path")" || fail "テキストを JSON に変換できません"
  if code="$(curl -sS --connect-timeout 3 --max-time 30 -X POST "$base_url/api/messages" \
    -H 'Content-Type: application/json' \
    --data-binary "$payload" \
    -o "$tmp_dir/body" -w '%{http_code}' 2>/dev/null)"; then
    handle_response "$code" "テキスト" "$tmp_dir/body"
  else
    curl_failure "$?"
  fi
  echo "fuguodrop にテキストを送信しました"
}

send_file() {
  local path="$1"
  local name="$2"
  local mime="$3"
  local encoded_name file_url code
  encoded_name="$(jq -rn --arg n "$name" '$n|@uri')" || fail "ファイル名をエンコードできません: $name"
  file_url="$base_url/api/files?name=$encoded_name"
  if code="$(curl -sS --connect-timeout 3 --max-time 30 -X PUT "$file_url" \
    -H "Content-Type: $mime" \
    --data-binary "@$path" \
    -o "$tmp_dir/body" -w '%{http_code}' 2>/dev/null)"; then
    handle_response "$code" "$name" "$tmp_dir/body"
  else
    curl_failure "$?"
  fi
}

list_status=0
clipboard_types="$(timeout 5 wl-paste --list-types 2>/dev/null)" || list_status=$?
if [[ "$list_status" -eq 124 ]]; then
  fail "クリップボードの読み取りがタイムアウトしました"
fi
if [[ "$list_status" -ne 0 ]]; then
  fail "クリップボードを読み取れません (Wayland セッションで実行してください)"
fi
if [[ "$clipboard_types" != *[![:space:]]* ]]; then
  fail "クリップボードが空です"
fi

if uri_type="$(clipboard_type text/uri-list "$clipboard_types")"; then
  read_clipboard_to "$uri_type" "$tmp_dir/uri-list"

  uris=()
  has_non_file=false
  while IFS= read -r uri || [[ -n "$uri" ]]; do
    uri="${uri%$'\r'}"
    if [[ -z "$uri" || "$uri" == \#* ]]; then
      continue
    fi
    if [[ "$uri" == file://* ]]; then
      uris+=("$uri")
    else
      has_non_file=true
    fi
  done < "$tmp_dir/uri-list"

  if [[ ${#uris[@]} -eq 0 && "$has_non_file" == false ]]; then
    fail "クリップボードが空です"
  fi

  if [[ "$has_non_file" == true ]]; then
    sed -e 's/\r$//' -e 's/\r/\n/g' "$tmp_dir/uri-list" > "$tmp_dir/uri-text" \
      || fail "uri-list を変換できません"
    send_text "$tmp_dir/uri-text"
  else
    paths=()
    for uri in "${uris[@]}"; do
      uri_to_path "$uri"
      if [[ ! -f "$decoded_path" || ! -r "$decoded_path" ]]; then
        fail "ファイルを読めません: $decoded_path"
      fi
      paths+=("$decoded_path")
    done
    for path in "${paths[@]}"; do
      send_file "$path" "${path##*/}" "$(mime_type_for "$path")"
    done
    echo "fuguodrop に ${#paths[@]} 件のファイルを送信しました"
  fi
elif image_type="$(clipboard_type image/png "$clipboard_types")"; then
  image_name="clipboard-$(date +%Y%m%d-%H%M%S).png"
  read_clipboard_to "$image_type" "$tmp_dir/$image_name"
  if [[ ! -s "$tmp_dir/$image_name" ]]; then
    fail "クリップボードの画像が空です"
  fi
  send_file "$tmp_dir/$image_name" "$image_name" "image/png"
  echo "fuguodrop に画像を送信しました"
elif text_type="$(clipboard_type text/plain "$clipboard_types")"; then
  read_clipboard_to "$text_type" "$tmp_dir/text"
  if [[ ! -s "$tmp_dir/text" ]]; then
    fail "クリップボードが空です"
  fi
  send_text "$tmp_dir/text"
else
  fail "未対応のクリップボード形式です: $(tr '\n' ' ' <<< "$clipboard_types")"
fi
