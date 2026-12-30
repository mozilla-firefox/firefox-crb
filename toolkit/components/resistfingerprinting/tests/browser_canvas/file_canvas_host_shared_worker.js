/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/* global CanvasCaseRunner, importScripts */

"use strict";

importScripts("canvas_cases.js");
self.onconnect = e => CanvasCaseRunner.installWorkerHandler(e.ports[0]);
