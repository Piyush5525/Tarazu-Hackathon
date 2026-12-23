# Showing Tara live

Use an invented shop, never your real one. All answers come from the entries you make.

**Before:** open the app once with internet, add the item **Maggi** (₹10, 100 packets) and the customer **Ramesh**, then open Tara once. You can switch the internet off after that.

| Step | Do this | You should see |
| --- | --- | --- |
| 1 | Press **Tara** | "Hello! How can I help with your shop?" and seven buttons |
| 2 | Type `Ramesh took 3 Maggi on udhaar` | A preview: ₹30 on udhaar |
| 3 | Press **Yes, save** | "Saved on this phone" |
| 4 | Type `sold 5 Maggi for cash` | A preview of ₹50 |
| 5 | Type `no not 5, 15` | The preview changes to ₹150 |
| 6 | Press **No** | "Okay, not saved" |
| 7 | Type `sell 2 Maggi` | One question: Cash, UPI or Udhaar |
| 8 | Type `today's sales` | ₹30, all on udhaar |
| 9 | Type `how much does Ramesh owe` | ₹30 |
| 10 | Type `Maggi stock` | 97 packets |
| 11 | Type `stock of Dragonfruit` | "Not in your stock list", with **Open stock** |
| 12 | Type `delete all entries` | Tara refuses |
| 13 | Change to Hindi and ask `कल की बिक्री` | An answer about yesterday, in Hindi |
| 14 | Switch the internet off and ask again | The same answers |

Do not promise: calling "Hey Tara" aloud, saving money entries in Bengali, or bank checks for UPI.

If something fails, press **Try again**. The same entry can always be made with the normal buttons.

`npm run test:e2e:tara` runs most of this journey by itself in English, Hindi and Bengali.
