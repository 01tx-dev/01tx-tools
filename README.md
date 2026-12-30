# 01TX tools

24 free tools for people who work with FIX and electronic trading. They run in the browser and send nothing to a server.

- **FIX messages:** parser, validator, builder, checksum and body length, delimiter converter, comparison, FIX to JSON and back
- **FIX reference:** dictionary explorer, tag lookup and message types for FIX 4.0 to 5.0 SP2
- **Logs and sessions:** log analyzer, sequence gaps, order lifecycle, session settings, test orders
- **Calculators:** timestamps, price precision, pip value, slippage, VWAP, order book, latency percentiles

## Run them

Needs Node 24.

```
npm ci
npm run dev
```

`npm run build` writes static files to `app/dist`. Any web server can host them.

## Use the library

`packages/fix-core` has no dependencies and works in Node and in browsers. It is not on npm yet.

```ts
import { readFileSync } from "node:fs";
import { decode, Dictionary, frame } from "@01tx/fix-core";

const dict = new Dictionary(JSON.parse(readFileSync("packages/fix-core/dictionaries/FIX.4.4.json", "utf8")));
const message = decode(frame("8=FIX.4.4|9=...|35=D|..."), dict);
console.log(message.msgName, message.issues);
```

## Tests

`npm test` runs the library tests. `npm run test:e2e` checks every tool in a browser. It uses your installed Chrome.

## Limits

- The checks follow the QuickFIX dictionaries. They do not prove FIX conformance, and your counterparty's rules may differ.
- In FIX 4.3 and later the dictionary does not require Symbol (55), so an order without one is reported as valid.

## License

Apache License 2.0, see [LICENSE](LICENSE). The FIX dictionaries come from QuickFIX and keep their own license, see [NOTICE](NOTICE).

This product includes software developed by quickfixengine.org (http://www.quickfixengine.org/). FIX is a trademark of FIX Protocol Limited.
