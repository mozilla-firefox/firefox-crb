/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  NetUtil: "resource://gre/modules/NetUtil.sys.mjs",
});

const SHELL = `<!doctype html>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<script type="module" src="chrome://browser/content/aiwindow/components/gentab.mjs"></script>
<body></body>
`;

function isMozAIChannel(channel) {
  return channel.URI.schemeIs("moz-ai");
}

/**
 * Renders application/vnd.mozilla.gentab+json documents of moz-ai: origins.
 * The document is replaced by an HTML shell that loads the GenTab engine, and
 * the engine fetches the GenTab document itself.
 */
export class GenTabConverter {
  QueryInterface = ChromeUtils.generateQI([
    "nsIStreamConverter",
    "nsIStreamListener",
    "nsIRequestObserver",
  ]);

  #listener = null;

  convert() {
    throw Components.Exception("", Cr.NS_ERROR_NOT_IMPLEMENTED);
  }

  asyncConvertData(fromType, toType, listener) {
    this.#listener = listener;
  }

  getConvertedType(fromType, channel) {
    if (!isMozAIChannel(channel)) {
      throw Components.Exception(
        "GenTab documents are only rendered for moz-ai: origins",
        Cr.NS_ERROR_NOT_AVAILABLE
      );
    }
    return "text/html";
  }

  onStartRequest(request) {
    request.QueryInterface(Ci.nsIChannel);
    if (!isMozAIChannel(request)) {
      request.cancel(Cr.NS_BINDING_ABORTED);
      this.#listener.onStartRequest(request);
      return;
    }

    request.contentType = "text/html";
    request.contentCharset = "UTF-8";
    this.#listener.onStartRequest(request);

    const stream = Cc["@mozilla.org/io/string-input-stream;1"].createInstance(
      Ci.nsIStringInputStream
    );
    stream.setUTF8Data(SHELL);
    this.#listener.onDataAvailable(request, stream, 0, stream.available());
  }

  onDataAvailable(request, inputStream, offset, count) {
    // The GenTab document is not part of the shell: the engine fetches it.
    lazy.NetUtil.readInputStream(inputStream, count);
  }

  onStopRequest(request, status) {
    this.#listener.onStopRequest(request, status);
    this.#listener = null;
  }
}
