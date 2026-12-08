---
name: naming
description: 変数・関数・メソッド・クラス・型・ファイル・テストの命名と改名、命名レビューで必ずロードする。名前が実体を指すか、誤解・否定・単位・対称性・スコープ・ドメイン言語の観点で規則とNG/OK例を扱う。README・コミットメッセージ・Issue の文面には使わない。
metadata:
  owner: boxfish
  type: Encoded Preference
  assumptions: コードの識別子の命名・改名・レビューを対象にし、自然言語の文章は対象外にする
  retirement: この命名規約が変わったとき
---

# Naming

## When to apply

使う:

- 変数・関数・メソッド・クラス・型・ファイル・テストに名前を付ける
- 既存の識別子を改名する
- 命名をレビューする（検出のみ。修正は依頼された場合）

使わない:

- 実装差分のレビュー手順 → `review`（naming は命名の規則と判定を提供する）
- テスト名の文体（普通体/可能形） → `testing`
- ファイル名・private メンバなどの表記規約 → `coding-style`
- 名前ではなく構造・分割・共有の判断 → `code-design`
- 状態の持ち方 → `state-design`
- README・コミットメッセージ・Issue の文面 → `readme-style` / `commit-style` / `issue-style`

## 手順

1. 実体を一文で言う。「これは何をするか・何であるか」を、呼び出し元や使う場所ではなく実体で書く
2. 品詞を決める。関数・メソッドは動詞句（真偽値を返すなら `isX` / `hasX`）、クラス・型・値は名詞句、テスト名は振る舞いと条件の文
3. スコープで長さを決める（→ 役割とスコープ）
4. 下の規則を順に当てる
5. 既存の語彙と揃える（→ 区別し、一貫させる）
6. 改名なら、呼び出し元・export・テスト・ファイル名まで直す
7. 名前が決まらないなら設計を見直す。責務が複数ある、または概念が未整理である可能性がある

## 規則

### 実体を指す（呼び出し元を指さない）

関数・変数は「何をするか・何であるか」で名付ける。呼び出し元の画面名・イベント名・呼び出し順を持ち込まない。

```
// NG: 呼び出し元の画面・イベント・出所を名前にしている
handleSaveButtonClick   // 実体は保存処理全般（ボタン専用ではない）
updateUserAfterModalClose
userFromApi             // 実体は単数の user

// OK
saveUser
updateUser
user / selectedUser
```

例外はイベントハンドラ。props は `onX`、実装は `handleX`。`handleX` の記法自体は正しく、NG なのは `ButtonClick` のように呼び出し元を名前に入れること。`map` / `filter` / `sort` に渡すコールバックはイベントではないので処理内容で名付ける（`toUser`, `isActive`）。イベントハンドラでも固有のドメイン動作しかしないならドメイン名を優先する（`onSubmit={saveUser}`）。

### 意図が伝わる・誤解させない

- 1文字・過度な省略を避ける。3行のループの `i` はよいが、広いスコープの `d` は `elapsedTimeInDays` に
- 名前と実体の型を合わせる。`userList` と名付けるなら実際に `List` 型にする（配列なら `users`）
- 似すぎた名前やノイズ語を避ける。`Product` / `ProductInfo` / `ProductData`、`Data` / `Info` / `Object` / `Manager` / `Helper` / `Util`
- 発音できる名前にする。`genymdhms` ではなく `generationTimestamp`
- マジックナンバーは値ではなく意味で名付けた定数にする（`MAX_RETRY_COUNT = 3`、`THREE` にしない）
- 組み込み名を隠さない。`Array`、`Object`、`Map`、`Set`、`Date`、`Promise`、`Error`、`undefined`

### 区別し、一貫させる

- 1概念1単語。`get` を使うなら `fetch` / `retrieve` を混ぜない
- 1単語1概念。`add` を加算とコレクション追加で兼用しない（後者は `append` / `insert`）
- 略語と表記を統一する。`index` / `idx`、`user` / `usr` を混ぜない
- ドメインのユビキタス言語を使う。業務・ドキュメント・会話と同じ語を使い、勝手に同義語を作らない

### 真偽値

- `is` / `has` / `can` / `should` + 肯定形。`isActive`、`hasChildren`、`canRetry`、`shouldRefresh`
- 否定を重ねない。`isNotEmpty` ではなく `hasItems` / `isPresent`。`isNotDisabled` のような否定の重ね方や、`disableX = false` を読む側に押し付けない
- `flag` / `status` を真偽値に使わない。何が真なのかわからない

### 単位と型

- 単位は名前に含める。`timeoutMs`、`delaySeconds`、`sizeBytes`、`priceJpy`、`angleRad`
- 型を名前に書かない。`strName`、`userArray`、`objConfig`。ただし単位と、`userId` vs `User` のような意味の違いは書く

### 対称性

対になる操作は対になる名前にする。

`open`/`close`、`start`/`stop`、`create`/`destroy`、`begin`/`end`、`min`/`max`、`first`/`last`、`source`/`target`、`from`/`to`、`push`/`pop`、`prev`/`next`

### 役割とスコープ

- スコープが広いほど長く、狭いほど短く
- `tmp` / `item` / `data` は本当に狭いスコープだけ。役割があるなら `pivot` / `candidate` / `visited` / `pending` / `remaining`

### 関数

- 動詞句にする。副作用があるなら命令形（`saveUser`）、返すだけなら問い合わせ形（`findUser`、`countUsers`）
- `get` は安価で副作用のないアクセサに限る。そうでなければ `load` / `fetch` / `compute` / `find`
- 戻り値を返す関数を `doX`、副作用がある関数を `isX` と名付けない
- `And` を含むなら責務が2つの疑い。分割できないか検討する
- 実装ではなく契約を名前にする。`smtpCall` ではなく `sendEmail`、`multiplyByRate` ではなく `calculateTax`

### クラス・型

- 名詞・名詞句。`Customer`、`AddressParser`
- 責務を隠すノイズ語は「意図が伝わる」の一覧に従う
- 技術的に一般的な用語（`JobQueue`、`AccountVisitor`）を優先し、適切な技術用語がなければ業務の用語（ユビキタス言語）を使う

### 文脈

- 意味のある文脈を加える。`street` / `city` / `zip` が並ぶなら `Address` にまとめる、または `addressStreet` のように接頭辞を付ける
- 余計な文脈を加えない。アプリ名の接頭辞を全型に付けない。`Customer` 内の `mailingAddress` は `address` で十分

### テスト名

- 振る舞いと条件を書く。`test1` / `works` ではなく `returnsEmptyListWhenNoUsers`、`rejectsExpiredToken`。文体は `testing` に従う

### React

- コンポーネントは `PascalCase`、フックは `useX`。props・ハンドラ・真偽値は上の規則と同じ

## 出力

- 命名案、または改名差分。各名前に「何を指すか」を1行添える
- レビューのときは検出のみ。修正は依頼された場合に行う
- 改名したら、呼び出し元・export・テスト・ファイル名も同じ差分に含める
- レビューの雛形: `対象: <file:line> / 現名: <old> / 提案: <new> / 指す実体: <1文>`

## 完了条件

- [ ] 名前は実体を指している。呼び出し元・出所・使う場所を指していない
- [ ] 1概念1単語、1単語1概念になっている
- [ ] 真偽値は肯定形の `is` / `has` / `can` / `should` か
- [ ] 単位・意味の違いが必要な名前にある。余計な型名はない
- [ ] 対になる名前に揃っている
- [ ] スコープに対して長さは適切で、`tmp` / `data` が残っていない
- [ ] 関数名は動詞句で、副作用と戻り値の区別を表している
- [ ] ドメインの語彙と一致している
- [ ] 組み込み名を隠していない
- [ ] すべての識別子について、その名前が指す実体を1文で説明できる
- [ ] 改名した場合、旧名の参照（コード・export・テスト・ファイル名）が残っていない（grep で確認した）
- [ ] 名前が付けられないものは、理由と分割案を報告した
- [ ] レビュー依頼ではファイルを書き換えていない
