/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);
const { ctypes } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ctypes/ctypes.sys.mjs"
);

const PAGE =
  "https://example.com/browser/dom/events/test/file_dragdrop_cloud_placeholder.html";
const CONTENT = "content of the placeholder";

let gController;

// Real placeholders need a registered cloud provider. The offline attribute
// makes us treat an ordinary file like one.
function markAsPlaceholder(path) {
  if (AppConstants.platform != "win") {
    return;
  }
  const FILE_ATTRIBUTE_OFFLINE = 0x1000;
  const kernel32 = ctypes.open("kernel32.dll");
  try {
    const setFileAttributes = kernel32.declare(
      "SetFileAttributesW",
      ctypes.winapi_abi,
      ctypes.bool,
      ctypes.char16_t.ptr,
      ctypes.uint32_t
    );
    ok(setFileAttributes(path, FILE_ATTRIBUTE_OFFLINE), "Set the attribute");
  } finally {
    kernel32.close();
  }
}

async function createFile(name, placeholder) {
  const path = PathUtils.join(PathUtils.tempDir, name);
  await IOUtils.writeUTF8(path, CONTENT);
  registerCleanupFunction(() => IOUtils.remove(path, { ignoreAbsent: true }));
  if (placeholder) {
    markAsPlaceholder(path);
  }
  return new FileUtils.File(path);
}

function startDrag(files) {
  const node = document.createXULElement("toolbarbutton");
  node.setAttribute("label", "Drag source");
  document.getElementById("navigator-toolbox").append(node);
  node.addEventListener(
    "dragstart",
    event =>
      files.forEach((file, i) =>
        event.dataTransfer.mozSetDataAt("application/x-moz-file", file, i)
      ),
    { once: true }
  );

  const init = { isSynthesized: false, button: 0, buttons: 1 };
  EventUtils.synthesizeMouse(node, 1, 1, { ...init, type: "mousedown" });
  EventUtils.synthesizeMouse(node, 3, 3, { ...init, type: "mousemove" });
  EventUtils.synthesizeMouse(node, 20, 20, { ...init, type: "mousemove" });
  ok(gController.mockDragService.getCurrentSession(window), "Drag started");
  return node;
}

async function dragAndDrop(browser, files) {
  // The content process has its own drag service.
  await SpecialPowers.spawn(browser, [], () => {
    Cc["@mozilla.org/widget/dragservice;1"].getService(
      Ci.nsIDragService
    ).neverAllowSessionIsSynthesizedForTests = true;
  });

  const node = startDrag(files);

  const rect = browser.getBoundingClientRect();
  const scale = window.devicePixelRatio;
  const x = (window.mozInnerScreenX + rect.x + 50) * scale;
  const y = (window.mozInnerScreenY + rect.y + 50) * scale;
  const send = type =>
    gController.sendEvent(browser.browsingContext, type, x, y);

  send(Ci.nsIMockDragServiceController.eDragEnter);
  await TestUtils.waitForCondition(() => {
    send(Ci.nsIMockDragServiceController.eDragOver);
    return SpecialPowers.spawn(
      browser,
      [],
      () => content.wrappedJSObject.dragOverCount
    );
  }, "Waiting for the page to accept the drag");
  send(Ci.nsIMockDragServiceController.eDrop);

  // The node only exists for this test.
  AccessibilityUtils.setEnv({
    mustHaveAccessibleRule: false,
    focusableRule: false,
  });
  EventUtils.synthesizeMouse(node, 20, 20, { type: "mouseup" });
  AccessibilityUtils.resetEnv();
  node.remove();
}

function waitForDrops(browser, count) {
  return SpecialPowers.spawn(browser, [count], async expected => {
    await ContentTaskUtils.waitForCondition(
      () => content.wrappedJSObject.drops.length >= expected,
      "Waiting for the drop"
    );
    return Cu.cloneInto(
      await content.wrappedJSObject.Promise.all(content.wrappedJSObject.drops),
      {}
    );
  });
}

add_setup(async function () {
  const oldService = Cc["@mozilla.org/widget/dragservice;1"].getService(
    Ci.nsIDragService
  );
  gController = oldService.getMockDragController();
  const cid = MockRegistrar.register(
    "@mozilla.org/widget/dragservice;1",
    gController.mockDragService
  );
  registerCleanupFunction(() => MockRegistrar.unregister(cid));
});

add_task(async function test_drop_placeholder() {
  const files = [
    await createFile("drop_placeholder.txt", true),
    await createFile("drop_ordinary.txt", false),
  ];
  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    for (let i = 1; i <= 2; i++) {
      await dragAndDrop(browser, files);

      const drops = await waitForDrops(browser, i);
      is(drops.length, i, "One drop event per drop");
      Assert.deepEqual(
        drops.at(-1),
        [
          { name: files[0].leafName, size: CONTENT.length, text: CONTENT },
          { name: files[1].leafName, size: CONTENT.length, text: CONTENT },
        ],
        "The page got the complete files"
      );
    }
  });
});

add_task(async function test_navigate_after_drop() {
  const files = [await createFile("navigate_placeholder.txt", true)];
  await BrowserTestUtils.withNewTab(PAGE, async browser => {
    await dragAndDrop(browser, files);
    BrowserTestUtils.startLoadingURIString(browser, PAGE + "?2");
    await BrowserTestUtils.browserLoaded(browser, false, PAGE + "?2");

    await dragAndDrop(browser, files);
    const drops = await waitForDrops(browser, 1);
    is(drops[0][0].size, CONTENT.length, "Dropping still works");
  });
});
