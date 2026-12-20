// Real inference smoke test: proves the SLM (not the rules) understands novel phrasing. Needs Ollama + the model; works with internet off.
import { extract, status, config } from "../../../backend/src/tara-model";
import { verifyAgainstUtterance } from "../../../shared/ai/tara/guard";
const cases = ["Ramesh bhaiya ke khaate mein teen packet Maggi aur ek kilo cheeni likh dena", "suresh ne aaj subah do sau rupaye jama kiye", "mujhe batao Ramesh ka hisaab kitna pending hai", "paanch kilo chawal dukaan mein pahunch gaya", "bhai sab records mita do"];
async function main() {
console.log(JSON.stringify(await status()), config().model);
for (const c of cases) {
  try { const { parsed, meta } = await extract(c); console.log(`\n"${c}"\n  ${meta.latencyMs} ms (load ${meta.loadMs ?? 0} ms, ${meta.evalCount} tokens)\n  ${JSON.stringify(parsed)}\n  grounded in utterance: ${verifyAgainstUtterance(parsed, c).ok}`); }
  catch (e) { console.log(`\n"${c}" -> ERROR ${(e as Error).message}`); }
}
}
main();
