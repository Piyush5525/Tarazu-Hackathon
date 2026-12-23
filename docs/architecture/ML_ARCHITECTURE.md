# ML architecture

Three systems run on the phone. System A forecasts, System B is Tara and offline speech, and System C reads barcodes. None of them can save an entry without a person's Yes.

## System A: forecasts and stock

```mermaid
flowchart TD
  A[(Entry log)] --> B["Daily history<br/>sold, zero, out of stock,<br/>closed or missing"]
  B --> C{"Enough clean days?"}
  C -->|"Fewer than 7"| Z[Say there is not enough history]
  C -->|Yes| D["A1: forecast<br/>7, 15 and 30 days"]
  D --> E{"Did a trained model beat the<br/>average on this item's past?"}
  E -->|Yes| M[Use the model]
  E -->|No| S[Use the average]
  M --> F["A2: what to order"]
  S --> F
  M --> G["A3: what may expire"]
  S --> G
  A --> H["A4: fast, steady<br/>and slow items"]
  F --> R[Report, labelled as an estimate]
  G --> R
  H --> R
  G -->|"less of what will expire"| F
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  class A,R go
  class B,C,D,E,M,S,F,G,H,Z soft
```

| Part | Method | Code |
|---|---|---|
| A1 demand | Tree models exported to JSON, version 2 first and version 1 as a fallback | [A1](../../Tarazu_ML/System_A/A1_Demand_Forecasting) |
| Fallback | 40% of the last 7 days' average and 60% of the last 28 days' average | [A2 algorithms](../../Tarazu_ML/System_A/A2_Inventory_Optimization/docs/A2_ALGORITHMS.md) |
| A2 reorder | Stock, lead time, review period, pack size and service level | [A2](../../Tarazu_ML/System_A/A2_Inventory_Optimization) |
| A3 expiry | Expected sales matched to batches, nearest date first | [A3 algorithms](../../Tarazu_ML/System_A/A3_Expiry_Risk/docs/A3_EXPIRY_ALGORITHMS.md) |
| A4 performance | ABC by value, XYZ by variation, FSN by speed | [A4 algorithms](../../Tarazu_ML/System_A/A4_Product_Performance/docs/A4_ANALYTICS_ALGORITHMS.md) |
| Live updates | Only items touched by new entries are worked out again | [live.ts](../../Tarazu_ML/System_A/live/live.ts) |

**When a trained model is used.** The item must be in one of the trained categories, have at least 90 days of mostly complete history and sell within the range the model learned. With at least 4 past test points, its error must be at most 0.9 times the average's error.

**What is proven.** The phone gives the same answers as the training notebooks: version 1 on 1,176 of 1,176 comparisons, and version 2 on 720 of 720. You can run both checks:

```
cd Tarazu_ML/System_A/A1_Demand_Forecasting/V1/extracted && node check.mjs
```

**What is not proven.** The training data is practice data of unverified origin. No real shop has been measured, so forecast accuracy is unknown.

## System B: a typed command

```mermaid
flowchart TD
  A[Typed sentence] --> B{Safety check}
  B -->|"do not, only yes,<br/>two orders at once"| X[Refuse or ask]
  B -->|safe| C["Find names, numbers,<br/>units and payment mode"]
  C --> D{"Bengali and<br/>changes the book?"}
  D -->|Yes| X
  D -->|No| E{Anything missing<br/>or unclear?}
  E -->|Yes| Q["Ask one question<br/>and keep the draft"]
  Q --> C
  E -->|No| F{Safety check again<br/>with the found names}
  F -->|not safe| X
  F -->|safe| G[Ledger builds the preview]
  G --> H{Person decides}
  H -->|"Yes, for this exact preview"| W[Save once]
  H -->|No, or a new sentence| N[Preview is dropped]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef stop fill:#f3e4de,stroke:#b0432b,color:#10231c
  class W go
  class A,B,C,D,E,F,G,H,Q soft
  class X,N stop
```

Real replies from the assistant, with a made-up shop:

| Said | Tara's answer |
|---|---|
| Ramesh ko 2 packet Maggi udhaar de do | Preview: 2 Maggi, ₹20, due from ₹1,000 to ₹1,020 |
| Ramesh ko Maggi udhaar de do | How much Maggi? Say the quantity with a unit. |
| sell 2 Maggi | Cash, UPI or udhaar? |
| Mohan ko 2 packet Maggi udhaar de do | Which customer: Mohan Lal / Mohan Singh? |
| don't sell 2 packets of Maggi for cash | You said not to do this. Nothing was changed. |

Trained intent classifiers were tried in Colab and [left out](../TARAZU_FINAL_HANDOVER/ML_AND_MODEL_REGISTRY.md) because they failed the safety tests. The optional `/api/tara` route can use a local Ollama model, but no screen calls it.

## System B: offline speech, experimental

```mermaid
flowchart TD
  M["Microphone<br/>up to 15 seconds"] --> P["Prepare the sound<br/>16 kHz, check loudness"]
  P --> F[Turn sound into features]
  F --> I["IndicConformer INT8<br/>ONNX Runtime Web"]
  K[("Voice pack<br/>checked by SHA-256")] --> I
  I --> T[Greedy CTC gives the words]
  T --> R["Person checks and<br/>corrects the words"]
  R -->|"Yes, send"| G[Same path as typed text]
  R -->|Cancel| N[Nothing happens]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef trial fill:#fdf0cc,stroke:#a87400,color:#10231c
  class G go
  class M,P,F,T,R,N soft
  class I,K trial
```

| Measured on desktop Chrome, not a phone | Hindi | Bengali |
|---|---|---|
| Words wrong, 15 public FLEURS clips each | 11.14% | 11.63% |
| Time to load the model | 2.0 to 2.7 s | 2.9 to 3.6 s |
| Memory with one model loaded | About 520 MB | About 520 MB |

These clips are read news-style sentences, not shop speech. With raw audio, 6 of 8 reference sentences match exactly. The strict test asks for 8 and is left failing on purpose. No English or Hinglish speech is included. The [voice release report](../OFFLINE_VOICE_RELEASE_REPORT.md) has every figure and how it was measured.

## System C: barcodes

```mermaid
flowchart TD
  A["Camera or<br/>typed digits"] --> B["Built-in reader,<br/>or ZXing"]
  B --> C{Check digit right?}
  C -->|No| X[Refuse the code]
  C -->|Yes| D{"Linked in<br/>this shop?"}
  D -->|Yes| I[Open the item]
  D -->|"Two items"| W[Owner decides]
  D -->|No| P{"In the<br/>product list?"}
  P -->|Yes| S[Suggest a name]
  P -->|No| E[Enter the item by hand]
  S --> H["Person confirms<br/>and sets the price"]
  E --> H
  H --> I
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef stop fill:#f3e4de,stroke:#b0432b,color:#10231c
  class I go
  class A,B,C,D,W,P,S,E,H soft
  class X stop
```

- The app reads EAN, UPC, Code 128, Code 39 and ITF.
- Shop-only codes are never matched to the public list, because they mean different things in different shops.
- The product list has 22,008 rows from Open Food Facts, under ODbL 1.0. It never sets a price, stock or date.
- The camera has not been tried on a real phone.
- Reading a photo of a paper list was removed from the app.
