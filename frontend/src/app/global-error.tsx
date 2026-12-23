"use client";
import Broken from "@/components/Broken";
// the whole frame failed, so this page brings its own html and body
export default function GlobalError(p: { error: Error; reset: () => void }) { return <html lang="en"><body style={{ margin: 0, background: "#f7f4ec" }}><Broken {...p} /></body></html>; }
