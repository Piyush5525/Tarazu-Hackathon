# Data flow

What happens to a sale, a due, a batch and a correction. Figures in the [showcase replays](../showcase/README.md) were recorded by running this code.

## A customer transaction

```mermaid
flowchart TD
  A["Choose items and<br/>Cash, UPI or Udhaar"] --> B{Payment mode}
  B -->|Cash| D[Work out the total in whole paise]
  B -->|UPI| C{Did the money arrive?}
  C -->|No| X[Not saved as paid]
  C -->|Yes| D
  B -->|Udhaar| K{Customer chosen?}
  K -->|No| K2[Ask for the customer]
  K2 --> D
  K -->|Yes| D
  D --> F[Suggest batches, nearest date first]
  F --> R{Is this right?}
  R -->|No| N[Nothing is saved]
  R -->|Yes| P{Is this role allowed?}
  P -->|No| O[Only the owner can do this]
  P -->|Yes| S[Save one entry on the phone]
  S --> U[Stock, dues and reports update]
  S --> V[Wait for sync]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef stop fill:#f3e4de,stroke:#b0432b,color:#10231c
  class S go
  class A,B,C,D,F,K,K2,R,P,U,V soft
  class X,N,O stop
```

The write path is [`commands.ts`](../../shared/core/shop/commands.ts), then [`client.ts`](../../shared/core/ledger/client.ts). The entry and its place in the outbox are saved together. An operation id makes a double tap save once.

## How entries become the book

```mermaid
flowchart TD
  E[(All entries<br/>on this phone)] --> D[Drop repeats by id]
  D --> O[Order by vector clock]
  O --> R[Apply cancellations once]
  R --> M["Add movements:<br/>sales, receipts, payments"]
  M --> C{"Do counts disagree<br/>without seeing each other?"}
  C -->|No| B[Stock and dues]
  C -->|Yes| K["Keep both,<br/>show the last agreed figure"]
  K --> W[Owner decides]
  W --> B
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  class E,B go
  class D,O,R,M,C,K,W soft
```

`project(events)` in [`project.ts`](../../shared/core/ledger/project.ts) is a pure function of the set of entries. Property tests shuffle and repeat entries across three phones and check that the result never changes.

| Entry | Changes stock | Changes a due |
|---|---|---|
| `SALE` | Down | Up by the unpaid part |
| `STOCK_IN`, `PURCHASE` | Up | No |
| `STOCK_ADJUST` | Up or down | No |
| `CREDIT_GIVEN` | No | Up |
| `PAYMENT` | No | Down |
| `STOCK_COUNT`, `BALANCE_SET` | Sets a figure | Sets a figure |
| `CUSTOMER_EDIT` | No | No |
| `REVERSAL` | Undoes one entry once | Undoes one entry once |
| `RESOLUTION` | The owner's decision | The owner's decision |

Other kinds record products, customers, barcodes, batches, suppliers, shop rules and UPI checks. All kinds are in [`types.ts`](../../shared/core/ledger/types.ts).

## Udhaar and repayment

```mermaid
stateDiagram-v2
  [*] --> Clear: Customer added
  Clear --> Owes: Udhaar sale or credit
  Owes --> Clear: Paid in full
  Clear --> Advance: Pays more than is due
  Advance --> Clear: Buys with the advance
  Owes --> Checking: Balances differ
  Checking --> Owes: Owner decides
```

More udhaar or a part payment keeps the customer in "Owes". A repayment is a `PAYMENT` entry. It lowers the due, moves no stock and is not counted as a sale. Two equal payments from the same customer within ten minutes on different phones are flagged for the owner, not removed.

## Batches and expiry

```mermaid
stateDiagram-v2
  [*] --> Available: Stock arrives with a date
  Available --> Close: 30 days or less
  Close --> Passed: Date goes by
  Available --> Sold: All packets sold
  Close --> Sold: All packets sold
  Available --> OnHold: Put on hold
  OnHold --> Available: Released
  Passed --> WrittenOff: Person writes it off
  Sold --> [*]
  WrittenOff --> [*]
```

- A receipt and its batch are one entry, so stock and batch cannot disagree.
- A date read from a code is marked as not checked until a person confirms it.
- A month-only date stays month-only. Tarazu does not invent a day.
- The counter suggests the earliest safe batch, and never one that has passed, is on hold or is damaged. Code: [`fefo.ts`](../../shared/core/shop/fefo.ts).

**Example, run on the real code.** On 23 December, sell 8 milk packets from three batches: 6 good until 26 December, 10 good until 30 December and 4 that passed on 20 December. The suggestion is 6 from the first and 2 from the second. The passed batch is left out.

## Returns

A part return writes two entries: a `REVERSAL` of the old bill, and a new `SALE` for the items kept, at the old prices and on the old date. Money back is never more than was paid. A helper can give money back only if the owner allows it, up to the owner's limit.
