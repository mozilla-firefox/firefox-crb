/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

// Center a fixed-width link so its CSS x-coordinate follows the viewport width.
const ZOOM_PAGE = `https://example.com/document-builder.sjs?html=${encodeURIComponent(
  '<a href="#link" style="display: block; width: 100px; margin-inline: auto">Zoom sample</a>'
)}`;

describe("Zoom controls in Firefox menus", () => {
  let tab;

  beforeEach(async () => {
    tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:blank");
    await FullZoomHelper.load(tab, ZOOM_PAGE);
  });

  // Teardown runs in reverse order, so reset zoom before closing the tab.
  afterEach(async () => {
    if (tab) {
      await BrowserTestUtils.removeTab(tab);
      tab = null;
    }
  });

  afterEach(async () => {
    if (tab) {
      await FullZoom.reset(tab.linkedBrowser);
    }
  });

  function linkPosition() {
    return SpecialPowers.spawn(
      tab.linkedBrowser,
      [],
      () => content.document.querySelector("a").getBoundingClientRect().x
    );
  }

  async function activateAndMeasure(activate, action, percent) {
    const indicator = document.getElementById("urlbar-zoom-button");
    const label = gNavigatorBundle.getFormattedString("zoom-button.label", [
      percent,
    ]);
    const updated = BrowserTestUtils.waitForMutationCondition(
      indicator,
      { attributes: true, attributeFilter: ["hidden", "label"] },
      () =>
        percent === 100
          ? indicator.hidden
          : !indicator.hidden && indicator.getAttribute("label") === label
    );
    await activate(action);
    await updated;
    return linkPosition();
  }

  async function checkZoomControls(activate) {
    const initialX = await linkPosition();

    Assert.less(
      await activateAndMeasure(activate, "Enlarge", 110),
      initialX,
      "At 110%, the centered link moves left in CSS pixels"
    );
    Assert.equal(
      await activateAndMeasure(activate, "Reset", 100),
      initialX,
      "Reset restores the link position and hides the zoom indicator"
    );
    Assert.greater(
      await activateAndMeasure(activate, "Reduce", 90),
      initialX,
      "At 90%, the centered link moves right in CSS pixels"
    );
    Assert.equal(
      await activateAndMeasure(activate, "Reset", 100),
      initialX,
      "Reset restores the link position after zooming out"
    );
  }

  async function closePopup(popup) {
    if (popup && popup.state !== "closed") {
      const hidden = BrowserTestUtils.waitForPopupEvent(popup, "hidden");
      popup.hidePopup();
      await hidden;
    }
  }

  describe("View > Zoom menu", () => {
    let menuBar;
    let restoreAutohide;

    beforeEach(() => {
      menuBar = document.getElementById("toolbar-menubar");
      restoreAutohide =
        AppConstants.platform !== "macosx" &&
        menuBar.getAttribute("autohide") === "true";
      if (restoreAutohide) {
        // Show the menu bar for this test without persisting a toolbar change.
        menuBar.setAttribute("autohide", "false");
      }
    });

    afterEach(() => {
      if (restoreAutohide) {
        menuBar.setAttribute("autohide", "true");
        restoreAutohide = false;
      }
    });

    afterEach(() =>
      closePopup(document.querySelector("#view-menu > menupopup"))
    );

    async function openMenu(menu) {
      const popup = menu.querySelector(":scope > menupopup");
      const shown = BrowserTestUtils.waitForPopupEvent(popup, "shown");
      EventUtils.synthesizeMouseAtCenter(menu, {});
      await shown;
      return popup;
    }

    it("updates page layout and the zoom indicator", () =>
      checkZoomControls(async action => {
        const item = document.getElementById(`menu_zoom${action}`);
        if (AppConstants.platform === "macosx") {
          // macOS draws the native menu bar outside the browser window.
          item.doCommand();
          return;
        }

        const viewPopup = await openMenu(document.getElementById("view-menu"));
        const zoomPopup = await openMenu(
          document.getElementById("viewFullZoomMenu")
        );
        const hidden = BrowserTestUtils.waitForPopupEvent(viewPopup, "hidden");
        zoomPopup.activateItem(item);
        await hidden;
      }));
  });

  describe("Firefox application menu", () => {
    beforeEach(async () => {
      const shown = BrowserTestUtils.waitForPopupEvent(PanelUI.panel, "shown");
      await PanelUI.show();
      await shown;
    });

    afterEach(() => closePopup(PanelUI.panel));

    it("updates page layout and the zoom indicator", () =>
      checkZoomControls(action => {
        const button = document.getElementById(`appMenu-zoom${action}-button2`);
        EventUtils.synthesizeMouseAtCenter(button, {});
      }));
  });
});
