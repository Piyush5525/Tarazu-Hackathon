let answer: boolean | undefined;
/** Macs get the frosted glass layout (components/desk); Windows and every other computer the dark green one (components/deskwin).
    To look at the other one on this computer, open the app once with ?look=mac or ?look=windows. It lasts until the tab is closed. */
export function isMac() {
  if (answer !== undefined || typeof window === "undefined") return answer ?? false;
  let look = new URLSearchParams(location.search).get("look");
  try { if (look) sessionStorage.setItem("tarazu-look", look); else look = sessionStorage.getItem("tarazu-look"); } catch { /* storage blocked */ }
  const n = navigator as Navigator & { userAgentData?: { platform?: string } };
  answer = look === "mac" || (look !== "windows" && /mac/i.test(n.userAgentData?.platform || n.platform || "") && n.maxTouchPoints < 2); // an iPad also says Mac, but has touch
  return answer;
}
