# @taniline/core

TaniLine の共通機能を置くパッケージです。現在の対象は Thrift Compact Protocol の値エンコード・デコードのみで、ログインや通信機能は含みません。

```js
import { encodeStruct, decodeStruct, i32 } from "@taniline/core";

const bytes = encodeStruct([{ id: 1, value: i32(42) }]);
const decoded = decodeStruct(bytes);
console.log(decoded.fields); // [{ id: 1, value: { type: "i32", value: 42 } }]
```
