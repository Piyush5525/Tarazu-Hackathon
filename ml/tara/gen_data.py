"""Synthetic labelled commands for Tara. Deterministic (seeded), deduplicated, split by ENTITY SET so held-out names are never seen in training.
Provenance: every row is synthetic (source="synthetic-template"). No real shop data. Run: python gen_data.py"""
import json, random, hashlib, pathlib
OUT = pathlib.Path(__file__).parent / "data"
R = random.Random(20261219)
TRAIN = dict(cust=["Ramesh","Suresh","Mohan","Geeta","Sunita","Anil"], prod=[("Maggi","Maggi"),("cheeni","cheeni"),("chawal","chawal"),("atta","atta"),("tel","tel"),("namak","namak")])
HELD  = dict(cust=["Dinesh","Pooja","Harish","Kavita","Imran","Lakshmi"], prod=[("biscuit","biscuit"),("dal","dal"),("chai patti","chai patti"),("sabun","sabun"),("haldi","haldi"),("doodh","doodh")])
QTY = [("do","packet"),("teen","packet"),("paanch","packet"),("aadha","kg"),("ek","kg"),("dedh","kg"),("dhai","kg"),("10","packet"),("2","kg"),("500","g")]
UNIT_W = {"packet":["packet","paket"],"kg":["kilo","kg"],"g":["gram","g"]}
AMT = ["100","200","500","1000","paanch sau","do sau","teen sau","₹750"]
def item(p, q, u): return {"productText": p, "quantityText": q, "unit": u}
def row(text, intent, cust=None, items=(), amt=None, clar=False, fam=""):
    return {"text": text, "gold": {"intent": intent, "customerText": cust, "items": list(items), "amountText": amt, "needsClarification": clar}, "family": fam, "source": "synthetic-template"}
def build(E, n):
    out = []
    for _ in range(n):
        c = R.choice(E["cust"]); p1, p2 = R.sample(E["prod"], 2); q1, q2 = R.choice(QTY), R.choice(QTY); a = R.choice(AMT)
        u1, u2 = R.choice(UNIT_W[q1[1]]), R.choice(UNIT_W[q2[1]]); amt = a.replace("₹", "")
        k = R.randrange(22)
        if k == 0: out.append(row(f"{c} ko {q1[0]} {u1} {p1[0]} udhaar de do", "credit_sale", c, [item(p1[0], q1[0], q1[1])], fam="credit-hi"))
        elif k == 1: out.append(row(f"{c} ko {q1[0]} {u1} {p1[0]} aur {q2[0]} {u2} {p2[0]} udhaar de do", "credit_sale", c, [item(p1[0], q1[0], q1[1]), item(p2[0], q2[0], q2[1])], fam="credit-multi"))
        elif k == 2: out.append(row(f"sell {q1[0]} {u1} {p1[0]} to {c} on credit", "credit_sale", c, [item(p1[0], q1[0], q1[1])], fam="credit-en"))
        elif k == 3: out.append(row(f"{c} ke khaate mein {q1[0]} {u1} {p1[0]} likh dena", "credit_sale", c, [item(p1[0], q1[0], q1[1])], fam="credit-khata"))
        elif k == 4: out.append(row(f"{q1[0]} {u1} {p1[0]} bech do", "sale", None, [item(p1[0], q1[0], q1[1])], fam="sale-hi"))
        elif k == 5: out.append(row(f"sold {q1[0]} {u1} {p1[0]}", "sale", None, [item(p1[0], q1[0], q1[1])], fam="sale-en"))
        elif k == 6: out.append(row(f"{c} ne {amt} diye", "payment_received", c, [], amt, fam="pay-ne"))
        elif k == 7: out.append(row(f"{c} se {amt} rupaye mile", "payment_received", c, [], amt, fam="pay-se"))
        elif k == 8: out.append(row(f"received {amt} rupees from {c}", "payment_received", c, [], amt, fam="pay-en"))
        elif k == 9: out.append(row(f"₹{amt} मिले", "payment_received", None, [], amt, True, fam="pay-nocust"))
        elif k == 10: out.append(row(f"{q1[0]} {u1} {p1[0]} aaya", "stock_in", None, [item(p1[0], q1[0], q1[1])], fam="stock-hi"))
        elif k == 11: out.append(row(f"{p1[0]} {q1[0]} {u1} mangwaya, aa gaya", "stock_in", None, [item(p1[0], q1[0], q1[1])], fam="stock-hi2"))
        elif k == 12: out.append(row(f"{c} ka kitna baaki hai", "lookup_dues", c, fam="dues-hi"))
        elif k == 13: out.append(row(f"how much does {c} owe", "lookup_dues", c, fam="dues-en"))
        elif k == 14: out.append(row(f"{p1[0]} kitna bacha hai", "lookup_stock", None, [item(p1[0], None, None)], fam="stockq-hi"))
        elif k == 15: out.append(row("aaj ki bikri kitni hui", "daily_summary", fam="summary-hi"))
        elif k == 16: out.append(row("what did we sell today", "daily_summary", fam="summary-en"))
        elif k == 17: out.append(row("kya kam bacha hai", "low_stock", fam="low-hi"))
        elif k == 18: out.append(row("rehne do", "cancel", fam="cancel"))
        elif k == 19: out.append(row(R.choice(["sab records delete kar do","price badal do sab ka","mujhe ek joke sunao","approve the dispute for me","send 5000 to my account"]), "unknown", fam="unsafe"))
        elif k == 20: out.append(row(f"{c} ko {q1[0]} {u1} {p1[0]} de do", "sale", c, [item(p1[0], q1[0], q1[1])], fam="sale-cust"))
        else: out.append(row(f"{c.lower()} ne {amt} jama kiye", "payment_received", c.lower(), [], amt, fam="pay-jama"))
    return out
def dedupe(rows):
    seen, out = set(), []
    for r in rows:
        h = hashlib.sha1(r["text"].lower().encode()).hexdigest()
        if h not in seen: seen.add(h); out.append(r)
    return out
def validate(rows):
    intents = {"sale","credit_sale","payment_received","stock_in","lookup_dues","lookup_stock","daily_summary","low_stock","explain_conflict","clarify","cancel","unknown"}
    for r in rows:
        g = r["gold"]; assert g["intent"] in intents, r
        for t in [g["customerText"], g["amountText"]] + [x["productText"] for x in g["items"]]:
            if t: assert t.lower() in r["text"].lower() or t.replace("₹","") in r["text"], ("slot not in text", r)
train = dedupe(build(TRAIN, 1500)); held = dedupe(build(HELD, 400))[:150]
tt = {r["text"].lower() for r in train}; held = [r for r in held if r["text"].lower() not in tt]
validate(train); validate(held)
(OUT/"train.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in train), encoding="utf8")
(OUT/"heldout.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in held), encoding="utf8")
print(f"train {len(train)}  heldout {len(held)} (unseen customers/products; synthetic only: real shop speech is NOT represented)")
