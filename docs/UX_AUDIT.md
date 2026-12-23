# Screen audit (24 December 2026)

Every page and sheet in `e2e/audit.mjs`, in English, Hindi and Bengali, at 320, 360, 375, 390, 412, 430, 768, 1024, 1366 and 1920 px, in desktop Chrome. No real phone was used.

| Finding | Severity | Result |
| --- | --- | --- |
| Text cut off or sideways scrolling on phone widths | - | None found |
| Page errors and failed requests | - | None found |
| Return sheet started with Cash already chosen | High | Fixed: nothing saves until Cash or UPI is pressed |
| Blank page after an update | High | Fixed, see the [Tara report](TARA_IMPROVEMENT_REPORT.md) |
| Desktop buttons 30 to 40 px high | Low | Press area made 48 px for the menu, chart and round buttons; their look is unchanged |
| Some desktop tabs and fields are about 40 px high | Low | Open |
| Report chart bars are 31 to 37 px wide on phones under 390 px | Low | Left as is: seven days must fit, and each bar is 221 px tall |
| "Clipped" items on desktop | - | False alarm: the moving skyline |
| "Untranslated" text | - | Names of the test shop, items and people |

**Sync status:** the top bar shows entries waiting to send. The Phones screen shows the last sync, the number waiting and customer changes on hold. There is no sign-out button that could remove unsent entries.
