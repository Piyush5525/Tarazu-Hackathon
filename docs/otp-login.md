# OTP login (no SMS, no internet)

A person who already belongs to a shop can sign a **new or reset phone** back in with their mobile number and a 6-digit code.
It does not replace starting a shop or joining with the owner's invite code; it is for "I changed my phone" and "the app was cleared".

## Where the code comes from

No SMS service is used (see the non-negotiables in `CLAUDE.md`). The code is shown in two places, both inside the shop:

1. **The shop computer's screen**: the `npm run serve` / `start-shop` window prints a boxed `TARAZU LOGIN CODE` with the person's name and a masked number.
2. **The owner's phone**: *More → Phones & backup → Login codes waiting* (refreshes every few seconds, with a Listen button).

The person reads it from there, face to face, and types it in.

## Rules

| | |
|---|---|
| Code | 6 digits, random, valid **5 minutes**, works **once** |
| Wrong tries | 5 per code, then the code is dead; the screen says how many are left |
| New code | at most every 30 s, 6 per hour per person; asking again cancels the older code |
| Unknown number | gets the same answer as a known one and no code is made, so the screen can not be used to find out who has an account |
| Removed person | gets no code and can not log in |
| Storage | the database keeps only a hash of `id:code`; the plain code lives in server memory until it expires or is used (a server restart forgets it: ask again) |
| Phone numbers | Indian mobiles (10 digits starting 6-9); `+91` and a leading `0` are accepted; one number belongs to one active person |

## API

| Route | Who | Body / result |
|---|---|---|
| `POST /api/auth/otp-request` | anyone | `{ phone }` → `{ ok, expiresAt, resendAfter, phone (masked) }` |
| `POST /api/auth/otp-verify` | anyone | `{ phone, code, deviceName }` → the same credentials as `/api/shop/join`; errors `bad_otp` (with `left`), `otp_locked`, `otp_expired`, `slow_down` |
| `GET /api/shop/otps` | owner | `{ items: [{ memberName, role, phone (masked), code, expiresAt }] }` |
| `POST /api/shop/phone` | signed-in person | `{ phone }`: add or change one's own login number |
| `POST /api/shop/create`, `/join` | as before | now also accept an optional `phone` |

## Database

Schema version 2 (appended to `MIGRATIONS`, never editing version 1): `members.phone` (nullable, unique among active members) and an `otps` table.
Existing shops upgrade in place; their people simply have no number until they add one in *Phones & backup → My login number*.

Tests: `tests/otp-login.test.ts` (codes, masking, tries, expiry, revoked people, owner-only list, upgrade from a version-1 database).
