export type ToolGroup = "messages" | "reference" | "logs" | "calculators";
export const toolGroups: { id: ToolGroup; title: string; description: string }[] = [
  { id: "messages", title: "FIX messages", description: "Read, check, build and convert single messages." },
  { id: "reference", title: "FIX reference", description: "Look up tags, values and message layouts from FIX 4.0 to 5.0 SP2." },
  { id: "logs", title: "Logs and sessions", description: "Find gaps, follow orders and set up sessions." },
  { id: "calculators", title: "Trading calculators", description: "Exact decimal math for prices, fills and latency." },
];

export interface Tool {
  slug: string;
  name: string;
  group: ToolGroup;
  description: string;
  /** Shown under the tool. Plain facts about how it works and what to watch for. */
  about: { title: string; text: string }[];
  related: string[];
}

export const tools: Tool[] = [
  {
    slug: "fix-parser", name: "FIX Message Parser", group: "messages",
    description: "Paste a FIX message and see every tag with its name, value and meaning, including repeating groups.",
    about: [
      { title: "What you can paste", text: "One message per line, copied from a log or a terminal. The delimiter is detected for you: SOH, pipe, ^A, semicolon and most other forms that log viewers produce." },
      { title: "Repeating groups", text: "Groups such as NoMDEntries (268) are split into numbered entries using the group definition for the message type, so you can tell which price belongs to which entry." },
      { title: "FIX versions", text: "The dictionary follows BeginString (8). FIX 4.0 to 4.4 and 5.0 SP2 are included. Sessions that use FIXT.1.1 are read with the 5.0 SP2 dictionary." },
    ],
    related: ["fix-validator", "tag-lookup", "fix-to-json"],
  },
  {
    slug: "fix-validator", name: "FIX Message Validator", group: "messages",
    description: "Check a FIX message for structure, length, checksum, required fields, data types and allowed values.",
    about: [
      { title: "What is checked", text: "Field order in the header and trailer, BodyLength (9), CheckSum (10), required fields, value formats, enum values, repeating group counts and order, and duplicate tags." },
      { title: "Rules about field combinations", text: "It also reports problems that are not in the dictionary itself, such as a limit order without a Price (44)." },
      { title: "What it does not tell you", text: "A message can be valid FIX and still be refused by your counterparty. Most venues add their own required tags and values, so keep their rules of engagement at hand." },
    ],
    related: ["fix-parser", "checksum-calculator", "message-comparator"],
  },
  {
    slug: "fix-builder", name: "FIX Message Builder", group: "messages",
    description: "Choose a message type, fill in the fields and get a FIX message with the right length and checksum.",
    about: [
      { title: "How it works", text: "Pick a version and a message type and the required fields are added for you. Add optional fields by tag number or by name." },
      { title: "Length and checksum", text: "BodyLength (9) and CheckSum (10) are calculated from the bytes of the finished message. You never need to fill them in." },
      { title: "Sending it", text: "A real session sets MsgSeqNum (34) and SendingTime (52) itself. If you send a built message through an engine, let the engine own the header." },
    ],
    related: ["fix-validator", "json-to-fix", "message-types"],
  },
  {
    slug: "checksum-calculator", name: "FIX CheckSum Calculator", group: "messages",
    description: "Calculate CheckSum (10) for a FIX message and compare it with the value the message carries.",
    about: [
      { title: "The calculation", text: "Add up every byte from the 8 of BeginString up to and including the delimiter before 10=, and take the remainder after dividing by 256. The result is always written with three digits, such as 007." },
      { title: "Why yours may differ", text: "The sum is made with the SOH delimiter (byte 1). A sum made over text that still contains pipes will be wrong. This tool converts the delimiter before it adds." },
      { title: "Fix the length first", text: "BodyLength (9) is part of the sum. If the length is wrong, correct it before you trust the checksum. The corrected message below does both." },
    ],
    related: ["body-length-calculator", "fix-validator", "soh-converter"],
  },
  {
    slug: "body-length-calculator", name: "FIX BodyLength Calculator", group: "messages",
    description: "Calculate BodyLength (9) for a FIX message and see exactly which part of the message is counted.",
    about: [
      { title: "What is counted", text: "Every byte after the delimiter that ends the 9= field, up to and including the delimiter before 10=." },
      { title: "Bytes, not characters", text: "A letter such as é takes two bytes in UTF-8. Length is counted in bytes, so text fields with accents or other scripts are a common cause of a length that is off by a few." },
      { title: "Delimiters count too", text: "Each SOH is one byte. Logs that show the delimiter as ^A or <SOH> make the message look longer than it is." },
    ],
    related: ["checksum-calculator", "fix-validator", "soh-converter"],
  },
  {
    slug: "soh-converter", name: "SOH Converter", group: "messages",
    description: "Convert FIX messages between SOH, pipe, ^A and other delimiters.",
    about: [
      { title: "What SOH is", text: "FIX separates fields with byte 1, called SOH. It has no visible form, so tools print it as |, ^A, \\x01 or nothing at all." },
      { title: "Watch for pipes in values", text: "If a text field contains a pipe, a plain search and replace breaks the message. This tool only splits where a tag number and an equals sign follow." },
      { title: "Pasting SOH", text: "Some terminals and chat programs drop control characters. If a pasted message looks glued together, copy it again from a tool that keeps them, or use the ^A form." },
    ],
    related: ["fix-parser", "checksum-calculator", "body-length-calculator"],
  },
  {
    slug: "message-comparator", name: "FIX Message Comparator", group: "messages",
    description: "Compare two FIX messages tag by tag and see what was added, removed or changed.",
    about: [
      { title: "How fields are matched", text: "Fields are matched by tag, and by position when a tag appears more than once. The order of fields does not matter for the comparison." },
      { title: "Hiding the noise", text: "Sequence number, sending time, length and checksum differ between almost any two messages. They are hidden until you ask for them." },
      { title: "When to use it", text: "Compare an order your counterparty accepted with one it rejected. The difference is often a single field." },
    ],
    related: ["fix-validator", "fix-parser", "order-lifecycle"],
  },
  {
    slug: "fix-to-json", name: "FIX to JSON", group: "messages",
    description: "Convert a FIX message to JSON with field names as keys and repeating groups as arrays.",
    about: [
      { title: "Shape of the output", text: "The JSON has three parts: header, body and trailer. Repeating groups become arrays of objects." },
      { title: "Values stay text", text: "Prices and quantities are kept as strings. Turning 1.08500 into a JSON number would lose the trailing zeros, and long quantities could lose digits." },
      { title: "Unknown tags", text: "A tag that is not in the dictionary keeps its number as the key, so nothing is dropped." },
    ],
    related: ["json-to-fix", "fix-parser", "message-types"],
  },
  {
    slug: "json-to-fix", name: "JSON to FIX", group: "messages",
    description: "Build a FIX message from JSON. Use field names or tag numbers as keys.",
    about: [
      { title: "Accepted input", text: "Either the output of the FIX to JSON tool, or a flat object with field names or tag numbers. Values can be text, numbers or true and false." },
      { title: "Order of fields", text: "Header fields and group entries are put in dictionary order. Length and checksum are calculated." },
      { title: "Send prices as text", text: "Write \"1.08500\" with quotes if the trailing zeros matter. A JSON number cannot keep them." },
    ],
    related: ["fix-to-json", "fix-builder", "fix-validator"],
  },
  {
    slug: "fix-dictionary", name: "FIX Dictionary Explorer", group: "reference",
    description: "Browse FIX messages and see every field, component and repeating group in order.",
    about: [
      { title: "Source of the data", text: "The definitions come from the open source QuickFIX data dictionaries. They describe the standard, not the changes a particular venue makes to it." },
      { title: "Components", text: "Fields that belong to a component block, such as Instrument, show the name of the block. On the wire a component has no marker of its own." },
      { title: "Groups", text: "The first field of a repeating group marks the start of each entry, so it must always be present and must come first." },
    ],
    related: ["tag-lookup", "message-types", "fix-builder"],
  },
  {
    slug: "tag-lookup", name: "FIX Tag Lookup", group: "reference",
    description: "Find a FIX tag by number or name, with its type, allowed values and the messages that use it.",
    about: [
      { title: "Searching", text: "Type a number such as 150, or part of a name such as exec. Values are searched too, so partial finds the statuses that mention a partial fill." },
      { title: "Differences between versions", text: "The same tag can change between versions. ExecType (150) is a good example: FIX 4.2 has separate values for a partial fill and a fill, and FIX 4.4 uses F for both." },
      { title: "Custom tags", text: "Tags from 5000 to 9999 are user defined. Their meaning is agreed between two parties, so you will only find them in the counterparty's documentation." },
    ],
    related: ["fix-dictionary", "message-types", "fix-parser"],
  },
  {
    slug: "message-types", name: "FIX Message Type Reference", group: "reference",
    description: "All FIX message types with their MsgType (35) codes, for every version from 4.0 to 5.0 SP2.",
    about: [
      { title: "Case matters", text: "MsgType is case sensitive. D is a NewOrderSingle and d is a SecurityDefinition." },
      { title: "Session and application messages", text: "Session messages keep the connection healthy: Logon, Heartbeat, TestRequest, ResendRequest, Reject, SequenceReset and Logout. Everything else carries business content." },
      { title: "The ones you meet first", text: "Most order entry work uses D (new order), F (cancel), G (replace), 8 (execution report) and 9 (cancel reject). Most price feeds use V, W, X and Y." },
    ],
    related: ["fix-dictionary", "tag-lookup", "fix-builder"],
  },
  {
    slug: "log-analyzer", name: "FIX Log Analyzer", group: "logs",
    description: "Open a FIX log and get message counts, sequence problems and order findings. The file stays on your computer.",
    about: [
      { title: "Large files", text: "The log is read piece by piece in a background thread, so the page stays responsive. The message list shows the first 5,000 messages and the analysis covers all of them." },
      { title: "Log formats", text: "It looks for FIX messages inside the text. Timestamps, thread names and other prefixes are fine, and so are files with several messages on one line." },
      { title: "Sensitive values", text: "Passwords and account numbers are masked on screen. The file itself is not changed." },
    ],
    related: ["sequence-gap-analyzer", "order-lifecycle", "fix-parser"],
  },
  {
    slug: "sequence-gap-analyzer", name: "Sequence Gap Analyzer", group: "logs",
    description: "Find missing, repeated and out of order MsgSeqNum values in a FIX log.",
    about: [
      { title: "How streams are separated", text: "Each pair of SenderCompID and TargetCompID has its own sequence. Both directions of a session are checked separately." },
      { title: "Recovered or lost", text: "A gap that is later filled by resent messages or a gap fill counts as recovered. Messages that never show up are reported separately, because those are the ones to look into." },
      { title: "Resets", text: "A Logon with ResetSeqNumFlag (141=Y) starts the sequence again at 1 and is not reported as an error." },
    ],
    related: ["log-analyzer", "order-lifecycle", "fix-validator"],
  },
  {
    slug: "order-lifecycle", name: "Order Lifecycle Visualizer", group: "logs",
    description: "Turn FIX messages into a timeline for each order, from new order to last fill, cancel or reject.",
    about: [
      { title: "How orders are followed", text: "Cancel and replace requests carry a new ClOrdID (11) and point back with OrigClOrdID (41). The tool follows that chain, so one order stays one timeline." },
      { title: "Checks", text: "It adds up the fills and compares them with CumQty (14) and LeavesQty (151). It also reports repeated ExecIDs, overfills, orders without an answer and reports without an order." },
      { title: "Timing", text: "The time to the first report is taken from SendingTime (52) on both sides. If the two clocks are not in sync, treat it as a rough figure." },
    ],
    related: ["log-analyzer", "sequence-gap-analyzer", "message-comparator"],
  },
  {
    slug: "session-config-generator", name: "FIX Session Config Generator", group: "logs",
    description: "Generate a session settings file for QuickFIX, QuickFIX/J, QuickFIX/n or QuickFIX/Go.",
    about: [
      { title: "What you get", text: "A settings file with a DEFAULT and a SESSION block. Check the store and log paths and point DataDictionary at the file that comes with your engine." },
      { title: "Session times", text: "StartTime and EndTime decide when sequence numbers reset. Both sides have to agree on them, including the time zone." },
      { title: "Reset on logon", text: "With ResetOnLogon=Y, messages missed during a disconnect cannot be recovered. It is handy in test environments. Ask your counterparty before you use it for orders." },
    ],
    related: ["test-data-generator", "fix-builder", "sequence-gap-analyzer"],
  },
  {
    slug: "test-data-generator", name: "FIX Test Data Generator", group: "logs",
    description: "Generate up to 10,000 valid NewOrderSingle messages with made-up values.",
    about: [
      { title: "Repeatable", text: "The same seed and settings always give the same orders, so a test that fails can be run again with the same input." },
      { title: "Valid messages", text: "Each message has the required fields, a correct length and a correct checksum, and sequence numbers that start at 1." },
      { title: "Synthetic values", text: "Prices and sizes are random. They are not market data, so do not use them to judge a strategy." },
    ],
    related: ["session-config-generator", "fix-validator", "log-analyzer"],
  },
  {
    slug: "timestamp-converter", name: "Unix Timestamp Converter", group: "calculators",
    description: "Convert between Unix time, FIX UTCTimestamp and ISO 8601, down to the nanosecond.",
    about: [
      { title: "Seconds, milliseconds or finer", text: "The unit is worked out from the number of digits, and you can set it yourself when the guess is wrong." },
      { title: "FIX time", text: "UTCTimestamp is written as 20260102-13:30:00.123 and is always UTC. There is no time zone in the value." },
      { title: "No lost digits", text: "Nanosecond values do not fit in the number type most languages use for JSON. This tool keeps every digit." },
    ],
    related: ["latency-percentiles", "fix-parser", "log-analyzer"],
  },
  {
    slug: "price-precision", name: "Price Precision Calculator", group: "calculators",
    description: "Check a price against a tick size and round it down, up or to the nearest tick.",
    about: [
      { title: "Why orders get rejected", text: "A price that is not a multiple of the tick size is one of the most common reasons for a rejected limit order." },
      { title: "Exact math", text: "In binary floating point, 0.1 + 0.2 is not 0.3, and tick checks fail for prices that look right. This tool uses decimal arithmetic." },
      { title: "Which way to round", text: "Rounding a buy limit up can make it trade at a worse price than you meant. Buy limits are usually rounded down and sell limits up." },
    ],
    related: ["pip-value", "slippage", "order-book"],
  },
  {
    slug: "pip-value", name: "FX Pip Value Calculator", group: "calculators",
    description: "Calculate what one pip is worth for a currency pair and position size.",
    about: [
      { title: "The formula", text: "Pip value in the quote currency is quantity times pip size. For 100,000 EURUSD and a pip of 0.0001 that is 10 USD." },
      { title: "Your account currency", text: "Multiply by the rate from the quote currency to your account currency. For USDJPY in a USD account, the rate is 1 divided by the USDJPY price." },
      { title: "Pip or point", text: "Most pairs use 0.0001 and yen pairs use 0.01. Many platforms show one more digit, called a point or pipette, which is a tenth of a pip." },
    ],
    related: ["slippage", "price-precision", "vwap"],
  },
  {
    slug: "slippage", name: "Slippage Calculator", group: "calculators",
    description: "Compare the price you expected with the price you got, per unit, in basis points and in money.",
    about: [
      { title: "Sign", text: "A positive result means you got a worse price than expected. A negative result means price improvement." },
      { title: "Pick the reference price", text: "The result depends on what you call the expected price. Common choices are the mid price when the order was sent, the quoted price and the limit price. Use the same one every time." },
      { title: "Several fills", text: "If the order was filled in parts, work out the average with the VWAP calculator first and use that as the executed price." },
    ],
    related: ["vwap", "pip-value", "order-book"],
  },
  {
    slug: "vwap", name: "VWAP Calculator", group: "calculators",
    description: "Calculate the volume weighted average price of a list of trades or fills.",
    about: [
      { title: "The formula", text: "Add up price times size for every trade and divide by the total size." },
      { title: "Checking AvgPx", text: "Paste the LastPx (31) and LastQty (32) of an order's fills and compare the result with AvgPx (6). They should match, apart from rounding." },
      { title: "Corrections", text: "Leave out trades that were canceled or corrected later, or the average will be off." },
    ],
    related: ["slippage", "order-book", "order-lifecycle"],
  },
  {
    slug: "order-book", name: "Order Book Visualizer", group: "calculators",
    description: "Draw an order book from price levels and see the average price for an order of any size.",
    about: [
      { title: "Input", text: "One level per line, price first and then size. The lines can be in any order." },
      { title: "Cost of size", text: "The order is filled level by level, starting with the best price. The average shows how much worse a large order does than the top of the book." },
      { title: "What it leaves out", text: "A real book changes while you trade. Hidden orders, other participants and last look are not part of this estimate." },
    ],
    related: ["vwap", "slippage", "price-precision"],
  },
  {
    slug: "latency-percentiles", name: "Latency Percentile Calculator", group: "calculators",
    description: "Paste latency measurements and get p50, p90, p95, p99 and p99.9 with a histogram.",
    about: [
      { title: "Method", text: "Percentiles use the nearest rank, so each figure is a value that was really measured and not an average of two." },
      { title: "Enough samples", text: "A p99.9 needs well over a thousand measurements before it says anything. With 100 values it is simply the maximum." },
      { title: "Coordinated omission", text: "If your load test waits for each answer before it sends the next request, slow periods produce fewer samples and the percentiles look better than they should." },
    ],
    related: ["timestamp-converter", "order-lifecycle", "log-analyzer"],
  },
];
export const getTool = (slug: string) => tools.find((t) => t.slug === slug);
