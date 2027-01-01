/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/* global CanvasCaseRunner, importScripts */

"use strict";

importScripts("canvas_cases.js");
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
// Replies go to the MessagePort the page sends with each message.
CanvasCaseRunner.installWorkerHandler();
