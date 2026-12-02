"use strict";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(clients.claim()));

self.addEventListener("fetch", event => {
  // With ?passthrough the worker gets the navigation but does not respond.
  if (
    event.request.mode != "navigate" ||
    self.location.search == "?passthrough"
  ) {
    return;
  }
  event.respondWith(
    new Response("<!DOCTYPE html><title>from service worker</title>", {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    })
  );
});
