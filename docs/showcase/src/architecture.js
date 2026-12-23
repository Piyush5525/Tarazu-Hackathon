// The architecture as it is in the code on main. tools/check.mjs fails if any `files` path below does not exist.
// status: working | optional | experimental | unconnected (the code exists and is tested, but no screen uses it yet)
export const REPO = "https://github.com/Piyush5525/Tarazu-Hackathon/blob/main/";

export const STATUS = {
  working: "Working in the app",
  optional: "Optional",
  experimental: "Experimental",
  unconnected: "Written, not connected to the app yet",
};

export const LAYERS = [
  { id: "users", name: "People" },
  { id: "screens", name: "Screens" },
  { id: "logic", name: "Shop rules" },
  { id: "brains", name: "Intelligence" },
  { id: "storage", name: "Storage on the phone" },
  { id: "sync", name: "Sync" },
];

const n = (id, layer, name, status, purpose, inputs, outputs, tech, files, offline) => ({ id, layer, name, status, purpose, inputs, outputs, tech, files, offline });

export const NODES = [
  n("owner", "users", "Shop owner", "working", "Runs the shop. Sees costs and profit, decides conflicts, adds and removes phones.", "Taps, typed sentences, barcodes", "Confirmed entries and decisions", "Role checked on the phone and again on the shop computer", ["shared/core/ledger/permissions.ts"], "Yes"),
  n("helper", "users", "Helper", "working", "Sells and takes payments on a second phone. Never receives cost prices.", "Taps, typed sentences, barcodes", "Confirmed entries", "Cost fields are removed before entries are sent to a helper", ["shared/core/ledger/permissions.ts", "shared/core/ledger/schema.ts"], "Yes"),

  n("phoneui", "screens", "Phone layout", "working", "The installable web app on a phone: bottom menu, big buttons, read aloud, Hindi, English and Bengali.", "Touch", "Opens one of the screens", "Next.js 15, React 19, Tailwind 4", ["frontend/src/components/Shell.tsx"], "Yes, after the first visit"),
  n("deskui", "screens", "Computer layout", "working", "The same data at 1024 px and wider, with a Mac look and a Windows look, Ctrl K search and Ctrl B to fold the menu.", "Mouse and keyboard", "Opens one of the screens", "React, loaded only on wide windows", ["frontend/src/components/desk/Desk.tsx", "frontend/src/components/deskwin/Desk.tsx"], "Yes, after the first visit"),
  n("billing", "screens", "Counter and billing", "working", "Sale, stock in, credit and payment. Every save is read back first.", "Items, quantity, Cash, UPI or Udhaar", "A request to save one entry", "React sheets", ["frontend/src/app/counter/page.tsx", "frontend/src/components/retail/Txn.tsx"], "Yes"),
  n("stockui", "screens", "Stock and batches", "working", "Items, counts, batches, expiry dates and write-offs.", "Counts, dates, batch numbers", "Stock and batch entries", "React", ["frontend/src/app/stock/page.tsx", "frontend/src/app/stock/batches/page.tsx"], "Yes"),
  n("scanui", "screens", "Scan", "working", "Camera or typed barcode. A person confirms the item before anything is saved.", "Camera picture or digits", "A code to look up", "React, getUserMedia", ["frontend/src/app/scan/page.tsx", "frontend/src/components/tarazu/Camera.tsx"], "Yes"),
  n("custui", "screens", "Customers", "working", "Who owes how much, new customers, edited details, credit and repayments.", "Names and amounts", "Customer and payment entries", "React", ["frontend/src/app/customers/page.tsx", "shared/core/ledger/customer.ts"], "Yes"),
  n("reportui", "screens", "Reports", "working", "Sales, payment modes, what to order and what is close to its date. The owner also gets profit and the UPI check.", "The book and System A", "Figures and labelled estimates", "React, plain SVG charts", ["frontend/src/app/insights/page.tsx", "frontend/src/app/owner/page.tsx", "frontend/src/app/owner/upi/page.tsx"], "Yes"),
  n("taraui", "screens", "Tara panel", "working", "The assistant button on every page. Type a sentence, read the preview, press Yes or No.", "Typed text, or reviewed speech", "A sentence for the gateway", "React, loaded when first opened", ["frontend/src/components/TaraLocal.tsx"], "Yes"),
  n("deviceui", "screens", "Phones and backup", "working", "Add helpers, remove phones, save and restore a backup, install voice packs.", "Helper login, backup file", "Account calls and backup files", "React", ["frontend/src/app/devices/page.tsx"], "Backup yes. Adding or removing a phone needs the shop computer"),

  n("login", "logic", "Login", "working", "Email or mobile number with a password. Passwords are stored as salted scrypt hashes on the shop computer. Eight wrong tries lock the account for five minutes.", "Login and password", "A token kept on that phone", "scrypt, SHA-256 token hashes", ["backend/src/store.ts", "frontend/src/app/api/auth/[op]/route.ts"], "Already signed in phones keep working. A new login needs the shop computer"),
  n("commands", "logic", "Shop commands", "working", "Turns a confirmed sale, receipt, return or count into ledger entries. One operation id per save, so a double tap saves once.", "Checked lines, customer, payment mode", "SALE, STOCK_IN, REVERSAL and other entries", "TypeScript, whole paise and base units", ["shared/core/shop/commands.ts", "shared/core/ledger/commands.ts"], "Yes"),
  n("preview", "logic", "Preview and Yes", "working", "Shows the exact figures before saving. For Tara the Yes carries a hash of that preview, so an old preview cannot be saved.", "Proposed entry", "Yes writes, No writes nothing", "SHA-256 preview hash", ["shared/core/shop/tara-commands.ts", "frontend/src/components/retail/forms.tsx"], "Yes"),
  n("rights", "logic", "Permission rules", "working", "What each role may write and see. Checked again by whoever stores the entry, not only by the screen. The owner can switch adding and editing customers off for a helper.", "Role and entry type", "Allowed, or a reason", "One rule table shared by phone and server", ["shared/core/ledger/permissions.ts", "shared/core/ledger/schema.ts", "shared/core/shop/policy.ts"], "Yes"),
  n("stamp", "logic", "Entry stamp", "working", "Gives each entry an id, the phone's next sequence number and a vector clock of what that phone had seen.", "Allowed entry", "A numbered, unchangeable entry", "Vector clocks, not wall clocks", ["shared/core/ledger/device.ts", "shared/core/ledger/types.ts"], "Yes"),

  n("sysa", "brains", "System A: forecasts", "working", "Expected sales, what to reorder, what may expire, fast and slow items. Runs in a background worker so a sale never waits.", "Ledger entries", "Labelled estimates with data warnings", "Decision trees and statistics in plain JavaScript, Web Worker", ["Tarazu_ML/System_A/live/worker.ts", "Tarazu_ML/System_A/orchestration/pipeline.ts", "frontend/src/lib/system-a.ts"], "Yes"),
  n("tarab", "brains", "System B: Tara", "working", "Understands a sentence with fixed rules: a safety check, then names, numbers and payment mode. It is not a language model.", "A sentence and the shop's own names", "A proposal, one question, an answer or a refusal", "Deterministic rules in TypeScript", ["shared/ai/tara/b2/assistant.ts", "shared/ai/tara/b2/gateway.ts", "shared/ai/tara/safety.ts"], "Yes"),
  n("speech", "brains", "Offline speech", "experimental", "Hindi and Bengali speech to text on the phone, after a voice pack is installed. The words are shown for correction first. Bengali can ask but not write.", "Up to 15 seconds of audio", "Text to check", "IndicConformer INT8, ONNX Runtime Web", ["shared/ai/speech/browser/ort-provider.ts", "shared/ai/speech/flow.ts"], "Yes, once the pack is installed"),
  n("barcode", "brains", "System C: barcodes", "working", "Reads EAN, UPC, Code 128, Code 39 and ITF, and checks the check digit.", "Camera frame or digits", "A product code", "Built-in reader, or ZXing in WebAssembly", ["frontend/src/components/tarazu/reader.ts", "shared/core/shop/gtin.ts", "shared/core/shop/gs1.ts"], "Yes. The camera has not been tried on a real phone"),
  n("fefo", "brains", "Nearest date first", "working", "Suggests which batch to sell from: earliest date first, never a passed date. The person confirms.", "Batches and today's date", "Batch suggestion", "Deterministic rules", ["shared/core/shop/fefo.ts", "shared/core/shop/batches.ts"], "Yes"),
  n("ollama", "brains", "Local model route", "optional", "A developer option that parses a sentence with a model on the shop computer. No screen calls it.", "A sentence", "A checked parse, never an action", "Ollama on loopback", ["backend/src/tara-model.ts", "frontend/src/app/api/tara/route.ts"], "Needs the shop computer"),

  n("log", "storage", "Entry log", "working", "Every sale, payment and correction, kept in order on the phone. Entries are added, never edited.", "Stamped entries", "The full history", "IndexedDB through Dexie", ["shared/core/ledger/client.ts"], "Yes"),
  n("book", "storage", "The book", "working", "Stock, dues and conflicts, worked out from the entries. Two phones with the same entries always show the same book.", "The entry log", "Stock, dues, conflicts", "A pure function, project(events)", ["shared/core/ledger/project.ts"], "Yes"),
  n("catalogue", "storage", "Product list", "working", "22,008 Indian products that can suggest a name for an unknown barcode. It never sets a price.", "A product code", "A name to confirm", "Open Food Facts data, ODbL", ["frontend/src/lib/catalogue.ts", "shared/core/shop/catalogue.ts"], "Yes, after the first visit"),
  n("shellcache", "storage", "Saved app files", "working", "Keeps the app itself on the phone so it opens with no network.", "Built files", "Screens while offline", "Service worker", ["frontend/scripts/gen-sw.mjs"], "Yes"),
  n("voicepack", "storage", "Voice packs", "experimental", "Speech model files, checked by SHA-256 when they load. About 203 MB for each language.", "Download from the shop computer", "Model files", "Origin private file system", ["shared/ai/speech/browser/opfs-storage.ts", "backend/speech-packs.mjs"], "Yes, once installed"),

  n("loop", "sync", "Sync loop", "working", "Pushes waiting entries, then pulls new ones. Runs about every 15 seconds and when the phone comes back online.", "Entries waiting on the phone", "The other phone's entries", "Push and pull with a cursor", ["shared/core/ledger/syncer.ts", "shared/core/ledger/client.ts"], "Waits and tries again"),
  n("server", "sync", "Shop computer", "working", "Checks and stores entries, then passes them on. It never does the shop's arithmetic for a phone.", "Pushed entries", "Accepted, duplicate, gap or refused", "Node.js 24, Next.js routes, HTTPS on the shop network", ["backend/server.mjs", "backend/src/store.ts", "frontend/src/app/api/sync/[op]/route.ts"], "Works on the local network with no internet"),
  n("sqlite", "sync", "Shop database", "working", "The shared copy of all entries, with automatic snapshots.", "Accepted entries", "Entries after a cursor", "SQLite in WAL mode", ["backend/src/store.ts", "backend/backup.mjs"], "Local to the shop"),
  n("hub", "sync", "Phone as server", "working", "With no computer, the owner's phone does the server's job and the helper's phone connects straight to it.", "The helper's entries", "The same checks and answers", "WebRTC on the same Wi-Fi", ["shared/core/ledger/hub.ts", "frontend/src/lib/p2p.ts"], "Yes, on the same Wi-Fi or hotspot"),
  n("review", "sync", "Conflicts", "working", "Two different counts stay side by side until the owner decides. The decision is a new entry.", "Entries that did not see each other", "One agreed value, history kept", "Vector clock comparison", ["shared/core/ledger/project.ts", "frontend/src/app/review/page.tsx"], "Yes"),
  n("signing", "sync", "Signed entries", "unconnected", "Ed25519 signatures, and relay through another phone. The server and tests support them, but the app does not register a key yet.", "Entry and phone key", "Proof of which phone wrote it", "Ed25519, XChaCha20-Poly1305", ["shared/core/sync/crypto.ts", "shared/core/sync/nearby.ts"], "Tested in code only"),
  n("radio", "sync", "Bluetooth link", "unconnected", "Direct phone to phone sync over Bluetooth or Wi-Fi Direct. The native part has never been compiled or run.", "Signed entries", "Signed entries", "Native bridge", ["shared/sdk/nearby-bridge.ts"], "Not available yet"),
];

// [from, to, what travels]
export const EDGES = [
  ["owner", "phoneui", "taps and words"], ["owner", "deskui", "mouse and keyboard"], ["helper", "phoneui", "taps and words"],
  ...["billing", "stockui", "scanui", "custui", "reportui", "taraui", "deviceui"].flatMap((s) => [["phoneui", s, "opens"], ["deskui", s, "opens"]]),
  ["billing", "commands", "sale, stock in, payment"], ["stockui", "commands", "counts, batches, dates"], ["custui", "commands", "customers, payments"],
  ["scanui", "barcode", "camera frame or digits"], ["barcode", "catalogue", "product code"], ["catalogue", "scanui", "suggested name"], ["barcode", "commands", "confirmed item"],
  ["taraui", "tarab", "typed sentence"], ["taraui", "speech", "recording"], ["speech", "taraui", "words to check"], ["voicepack", "speech", "model files"],
  ["tarab", "commands", "checked proposal"], ["book", "tarab", "names and balances"], ["sysa", "tarab", "order and expiry answers"],
  ["commands", "preview", "proposed entry"], ["preview", "rights", "after Yes"], ["rights", "stamp", "allowed entry"], ["stamp", "log", "numbered entry"],
  ["log", "book", "all entries"], ["book", "billing", "stock and dues"], ["book", "reportui", "figures"], ["book", "fefo", "batches"], ["fefo", "commands", "suggested batch"],
  ["log", "sysa", "new entries"], ["sysa", "reportui", "estimates"],
  ["log", "loop", "waiting entries"], ["loop", "log", "received entries"], ["loop", "server", "push and pull"], ["loop", "hub", "push and pull"], ["server", "sqlite", "accepted entries"], ["hub", "log", "stored on the owner's phone"],
  ["book", "review", "different counts"], ["review", "rights", "owner's decision"],
  ["login", "server", "login and accounts"], ["deviceui", "login", "helper accounts"], ["server", "voicepack", "pack download"], ["shellcache", "phoneui", "app files"],
  ["server", "ollama", "sentence to parse"], ["signing", "server", "signature check"], ["radio", "signing", "carries signed entries"],
].map(([from, to, what]) => ({ id: from + ">" + to, from, to, what }));

export const byId = new Map(NODES.map((x) => [x.id, x]));
export const srcUrl = (f) => REPO + f.split("/").map(encodeURIComponent).join("/");
