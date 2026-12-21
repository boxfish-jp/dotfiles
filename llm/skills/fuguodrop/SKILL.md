---
name: fuguodrop
description: ファイルやテキストを fuguodrop に送り、他の端末から取り出せるようにする。「fuguodrop に送って」「スマホに送って」「アップロードして」と言われたとき、または成果物を別の端末で開きたいときに使う。送信先がメール・Slack・GitHub などと指定されたときには使わない。
metadata:
  owner: boxfish
  type: Encoded Preference
  assumptions: fuguodrop が自宅 LAN 内 (http://192.168.68.16:8080) で起動している
  retirement: fuguodrop を使わなくなったとき、または DSH に型付きの送信ツールが入ったとき
---

# Fuguodrop

fuguodrop は自宅 LAN のファイル・テキスト置き場。送った内容は、同じサーバーに繋がる他の端末から取り出せる。

送信先: `http://192.168.68.16:8080`（以降 `$fuguodrop_url`。各スニペットは単体で動くよう先頭で定義している）

## When to apply

使う:

- 「fuguodrop に送って」「スマホに送って」「アップロードして」と言われたとき
- 作ったファイルを別の端末で開きたいとき

使わない:

- 送信先がメール・Slack・GitHub などと指定されたとき
- 同じ端末でユーザーに見せるだけなら `present` ツールで足りる

ユーザーが送信を依頼したときだけ実行する。自主的に送らない。

## ファイルを送る

```bash
fuguodrop_url=http://192.168.68.16:8080
path=/absolute/path/to/file
[[ -r "$path" ]] || { echo "読めません: $path"; exit 1; }
ext="${path##*.}"; ext="${ext,,}"
case "$ext" in
  png) mime=image/png ;;
  jpg|jpeg) mime=image/jpeg ;;
  gif) mime=image/gif ;;
  webp) mime=image/webp ;;
  pdf) mime=application/pdf ;;
  md) mime=text/markdown ;;
  txt) mime=text/plain ;;
  json) mime=application/json ;;
  *) mime=application/octet-stream ;;
esac
curl --fail-with-body -sS -X PUT --data-binary @"$path" \
  -H "Content-Type: $mime" \
  --url-query "name=$(basename "$path")" \
  "$fuguodrop_url/api/files"
```

- `path` は絶対パスにする（相対パスは cwd 依存になる）
- `-H "Content-Type: ..."` は保存される mime になるので必ず付ける。`file` コマンドが無い環境があるので拡張子から決める
- `--data-binary` でないと改行やバイナリが壊れる
- `name` は `--url-query` に渡して URL エンコードさせる。省略すると `file` という名前になり、元のファイル名が失われる

## テキストを送る

400 文字を超えるテキストは、メッセージではなく `.txt` ファイルとして送る。

```bash
fuguodrop_url=http://192.168.68.16:8080
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT
text_file="$tmp_dir/text-$(date +%Y%m%d-%H%M%S).txt"
cat > "$text_file" <<'EOF'
送りたいテキスト
EOF
count="$(jq -Rs 'length' < "$text_file")" || { echo "文字数を数えられません"; exit 1; }
if (( count <= 400 )); then
  jq -Rs '{text:.}' < "$text_file" \
    | curl --fail-with-body -sS -X POST "$fuguodrop_url/api/messages" \
        -H 'Content-Type: application/json' \
        --data-binary @-
else
  curl --fail-with-body -sS -X PUT \
    --data-binary @"$text_file" \
    -H 'Content-Type: text/plain' \
    --url-query "name=$(basename "$text_file")" \
    "$fuguodrop_url/api/files"
fi
```

- 文字数は `jq -Rs 'length'` で数える（UTF-8 のコードポイント数。`wc -m` はロケールによってバイト数になる）
- 元が拡張子付きのテキストファイルなら、拡張子を変えずにそのファイルを「ファイルを送る」で送る
- 必ず `jq` で JSON 化する。`-d '{"text":"..."}'` に直接埋め込むと、引用符・改行・バックスラッシュで壊れる
- heredoc でファイルに書けば、本文に `'` が入っても、末尾の改行もそのまま残る

## 応答の扱い

成功すると JSON が返る。

ファイル:

```json
{"id":8,"kind":"file","file":{"name":"report.md","stored":"daed97b2-...","size":8,"mime":"text/markdown"}}
```

テキスト:

```json
{"id":9,"kind":"text","text":"..."}
```

- ファイル: 取得 URL は `$fuguodrop_url/files/<stored>`。この URL をユーザーに伝える
- テキスト: 取得 URL は返らない。送信した旨と `id` を伝える

`curl --fail-with-body` は 2xx 以外で非ゼロ終了し、応答 body はそのまま表示される。

- 終了コード 22: HTTP エラー。413 ならサイズ超過、400 / 500 などは body の `{"error":"..."}` を伝える
- 終了コード 7 / 28: 接続できない。fuguodrop が起動していない可能性を伝える

## 完了条件

ファイルなら取得 URL、テキストなら `id` をユーザーに伝えたら完了。2xx 以外なら取得 URL を作らず、エラーを伝える。
