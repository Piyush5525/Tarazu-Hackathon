"use client";
import { create } from "zustand";

export type Lang = "en" | "hi" | "bn";

type Prefs = {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** "read every screen to me" */
  autoRead: boolean;
  setAutoRead: (on: boolean) => void;
  /** Latin (1 2 3) or native (१ २ ३ / ১ ২ ৩) digits */
  digits: "latin" | "native";
  setDigits: (d: "latin" | "native") => void;
  /** load saved preferences from this phone (call once on the client) */
  initPrefs: () => void;
};

const savedLang = (): Lang => {
  try {
    const l = localStorage.getItem("tarazu-lang");
    if (l === "hi" || l === "bn" || l === "en") return l;
  } catch { /* storage blocked */ }
  return "hi";
};

export const useStore = create<Prefs>((set) => ({
  lang: "hi",
  autoRead: false,
  digits: "latin",
  setLang: (lang) => { try { localStorage.setItem("tarazu-lang", lang); } catch { /* ignore */ } set({ lang }); },
  setAutoRead: (autoRead) => { try { localStorage.setItem("tarazu-autoread", autoRead ? "1" : ""); } catch { /* ignore */ } set({ autoRead }); },
  setDigits: (digits) => { try { localStorage.setItem("tarazu-digits", digits); } catch { /* ignore */ } set({ digits }); },
  initPrefs: () => {
    let autoRead = false, digits: "latin" | "native" = "latin";
    try { autoRead = localStorage.getItem("tarazu-autoread") === "1"; digits = localStorage.getItem("tarazu-digits") === "native" ? "native" : "latin"; } catch { /* ignore */ }
    set({ lang: savedLang(), autoRead, digits });
  },
}));
