"use client";
// Connects the shop commands to the phone's durable store (IndexedDB through ledger/client.ts). Every command resolves only after the commit.
import { command, getCore, roleOf } from "../ledger/client";
import type { Projection } from "../ledger/project";
import type { Sink } from "./commands";

export const clientSink = (): Sink => ({
  get role() { return roleOf(); },
  get book(): Projection { const c = getCore(); if (!c) throw new Error("the shop is not open yet"); return c.book; },
  create: (data, o) => command(data, o),
});
