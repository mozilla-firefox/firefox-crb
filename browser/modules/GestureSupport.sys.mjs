/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Simple gestures support
//
// As per bug #412486, web content must not be allowed to receive any
// simple gesture events.  Multi-touch gesture APIs are in their
// infancy and we do NOT want to be forced into supporting an API that
// will probably have to change in the future.  (The current Mac OS X
// API is undocumented and was reverse-engineered.)  Until support is
// implemented in the event dispatcher to keep these events as
// chrome-only, we must listen for the simple gesture events during
// the capturing phase and call stopPropagation on every event.

const BACK_COMMAND = "Browser:BackOrBackDuplicate";
const FORWARD_COMMAND = "Browser:ForwardOrForwardDuplicate";

/**
 * Handles the simple gesture events of a browser window. Each window has its
 * own instance, created by `init`; use `GestureSupport.forWindow(window)` to
 * get it.
 */
export class GestureSupport {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   */
  static init(window) {
    let instance = new GestureSupport(window);
    GestureSupport.#instances.set(window, instance);
    instance.#toggleListeners(true);
  }

  /**
   * @param {Window} window
   */
  static uninit(window) {
    GestureSupport.#instances.get(window)?.#toggleListeners(false);
    GestureSupport.#instances.delete(window);
  }

  /**
   * @param {Window} window
   * @returns {GestureSupport|undefined}
   */
  static forWindow(window) {
    return GestureSupport.#instances.get(window);
  }

  #window;
  #currentRotation = 0;
  #lastRotateDelta = 0;

  static #ROTATE_MOMENTUM_THRESHOLD = 0.75;

  static #GESTURE_EVENTS = [
    "SwipeGestureMayStart",
    "SwipeGestureStart",
    "SwipeGestureUpdate",
    "SwipeGestureEnd",
    "SwipeGesture",
    "MagnifyGestureStart",
    "MagnifyGestureUpdate",
    "MagnifyGesture",
    "RotateGestureStart",
    "RotateGestureUpdate",
    "RotateGesture",
    "TapGesture",
    "PressTapGesture",
  ];

  /**
   * @param {Window} window The browser window that receives the gestures.
   */
  constructor(window) {
    this.#window = window;
  }

  /**
   * Add or remove mouse gesture event listeners.
   *
   * @param aAddListener
   *        True to add listeners and false to remove them.
   */
  #toggleListeners(aAddListener) {
    let { tabbox } = this.#window.gBrowser;
    for (let event of GestureSupport.#GESTURE_EVENTS) {
      if (aAddListener) {
        tabbox.addEventListener("Moz" + event, this, true);
      } else {
        tabbox.removeEventListener("Moz" + event, this, true);
      }
    }
  }

  /**
   * Dispatch events based on the type of mouse gesture event. For now, make
   * sure to stop propagation of every gesture event so that web content cannot
   * receive gesture events.
   *
   * @param aEvent
   *        The gesture event to handle
   */
  handleEvent(aEvent) {
    if (
      !Services.prefs.getBoolPref(
        "dom.debug.propagate_gesture_events_through_content"
      )
    ) {
      aEvent.stopPropagation();
    }

    // Create a preference object with some defaults
    let def = (aThreshold, aLatched) => ({
      threshold: aThreshold,
      latched: !!aLatched,
    });

    switch (aEvent.type) {
      case "MozSwipeGestureMayStart":
        if (this._shouldDoSwipeGesture(aEvent)) {
          aEvent.preventDefault();
        }
        break;
      case "MozSwipeGestureStart":
        aEvent.preventDefault();
        this.#setupSwipeGesture();
        break;
      case "MozSwipeGestureUpdate":
        aEvent.preventDefault();
        this.#doUpdate(aEvent);
        break;
      case "MozSwipeGestureEnd":
        aEvent.preventDefault();
        this.#doEnd(aEvent);
        break;
      case "MozSwipeGesture":
        aEvent.preventDefault();
        this.#onSwipe(aEvent);
        break;
      case "MozMagnifyGestureStart":
        aEvent.preventDefault();
        this.#setupGesture(aEvent, "pinch", def(25, 0), "out", "in");
        break;
      case "MozRotateGestureStart":
        aEvent.preventDefault();
        this.#setupGesture(aEvent, "twist", def(25, 0), "right", "left");
        break;
      case "MozMagnifyGestureUpdate":
      case "MozRotateGestureUpdate":
        aEvent.preventDefault();
        this.#doUpdate(aEvent);
        break;
      case "MozTapGesture":
        aEvent.preventDefault();
        this.#doAction(aEvent, ["tap"]);
        break;
      case "MozRotateGesture":
        aEvent.preventDefault();
        this.#doAction(aEvent, ["twist", "end"]);
        break;
      /* case "MozPressTapGesture":
        break; */
    }
  }

  /**
   * Called at the start of "pinch" and "twist" gestures to setup all of the
   * information needed to process the gesture
   *
   * @param aEvent
   *        The continual motion start event to handle
   * @param aGesture
   *        Name of the gesture to handle
   * @param aPref
   *        Preference object with the names of preferences and defaults
   * @param aInc
   *        Command to trigger for increasing motion (without gesture name)
   * @param aDec
   *        Command to trigger for decreasing motion (without gesture name)
   */
  #setupGesture(aEvent, aGesture, aPref, aInc, aDec) {
    // Try to load user-set values from preferences
    for (let [pref, def] of Object.entries(aPref)) {
      aPref[pref] = GestureSupport.#getPref(aGesture + "." + pref, def);
    }

    // Keep track of the total deltas and latching behavior
    let offset = 0;
    let latchDir = aEvent.delta > 0 ? 1 : -1;
    let isLatched = false;

    // Create the update function here to capture closure state
    this.#doUpdate = updateEvent => {
      // Update the offset with new event data
      offset += updateEvent.delta;

      // Check if the cumulative deltas exceed the threshold
      if (Math.abs(offset) > aPref.threshold) {
        // Trigger the action if we don't care about latching; otherwise, make
        // sure either we're not latched and going the same direction of the
        // initial motion; or we're latched and going the opposite way
        let sameDir = (latchDir ^ offset) >= 0;
        if (!aPref.latched || isLatched ^ sameDir) {
          this.#doAction(updateEvent, [aGesture, offset > 0 ? aInc : aDec]);

          // We must be getting latched or leaving it, so just toggle
          isLatched = !isLatched;
        }

        // Reset motion counter to prepare for more of the same gesture
        offset = 0;
      }
    };

    // The start event also contains deltas, so handle an update right away
    this.#doUpdate(aEvent);
  }

  /**
   * Checks whether a swipe gesture event can navigate the browser history or
   * not.
   *
   * @param leftCommand
   *        the command registered as `browser.gesture.swipe.left`.
   * @param rightCommand
   *        the command registered as `browser.gesture.swipe.right`.
   * @return true if the swipe event may navigate the history, false othwerwise.
   */
  static #swipeNavigatesHistory(leftCommand, rightCommand) {
    return (
      leftCommand == BACK_COMMAND ||
      leftCommand == FORWARD_COMMAND ||
      rightCommand == BACK_COMMAND ||
      rightCommand == FORWARD_COMMAND
    );
  }

  /**
   * Checks whether we want to start a swipe for aEvent and sets
   * aEvent.allowedDirections to the right values.
   *
   * @param aEvent
   *        The swipe gesture "MayStart" event.
   * @return true if we're willing to start a swipe for this event, false
   *         otherwise.
   */
  _shouldDoSwipeGesture(aEvent) {
    let { document, gMultiProcessBrowser } = this.#window;

    // A cropped mini window frames one specific region of one page, so it has
    // no business navigating: its back/forward buttons are hidden and their
    // keys disabled. Swipes run the command directly rather than through the
    // keyset, so they have to be turned away here too.
    if (document.documentElement.hasAttribute("cropped-mini-window")) {
      return false;
    }

    const leftCommand = GestureSupport.getCommand(aEvent, ["swipe", "left"]);
    const rightCommand = GestureSupport.getCommand(aEvent, ["swipe", "right"]);

    if (!GestureSupport.#swipeNavigatesHistory(leftCommand, rightCommand)) {
      return false;
    }

    let isVerticalSwipe = false;
    if (aEvent.direction == aEvent.DIRECTION_UP) {
      if (gMultiProcessBrowser || this.#window.content.pageYOffset > 0) {
        return false;
      }
      isVerticalSwipe = true;
    } else if (aEvent.direction == aEvent.DIRECTION_DOWN) {
      if (
        gMultiProcessBrowser ||
        this.#window.content.pageYOffset < this.#window.content.scrollMaxY
      ) {
        return false;
      }
      isVerticalSwipe = true;
    }
    if (isVerticalSwipe) {
      // Vertical overscroll has been temporarily disabled until bug 939480 is
      // fixed.
      return false;
    }

    let historySwipeAnimation = HistorySwipeAnimation.forWindow(this.#window);
    if (!historySwipeAnimation) {
      return false;
    }
    let canGoBack = historySwipeAnimation.canGoBack();
    let canGoForward = historySwipeAnimation.canGoForward();
    let isLTR = historySwipeAnimation.isLTR;

    if (
      (leftCommand == BACK_COMMAND && canGoBack) ||
      (leftCommand == FORWARD_COMMAND && canGoForward)
    ) {
      aEvent.allowedDirections |= isLTR
        ? aEvent.DIRECTION_LEFT
        : aEvent.DIRECTION_RIGHT;
    }

    if (
      (rightCommand == BACK_COMMAND && canGoBack) ||
      (rightCommand == FORWARD_COMMAND && canGoForward)
    ) {
      aEvent.allowedDirections |= isLTR
        ? aEvent.DIRECTION_RIGHT
        : aEvent.DIRECTION_LEFT;
    }

    return canGoBack || canGoForward;
  }

  /**
   * Sets up swipe gestures. This includes setting up swipe animations for the
   * gesture, if enabled.
   *
   * @param aEvent
   *        The swipe gesture start event.
   * @return true if swipe gestures could successfully be set up, false
   *         othwerwise.
   */
  #setupSwipeGesture() {
    let historySwipeAnimation = HistorySwipeAnimation.forWindow(this.#window);
    historySwipeAnimation?.startAnimation();

    this.#doUpdate = aEvent => {
      historySwipeAnimation?.updateAnimation({
        event: aEvent,
        delta: aEvent.delta,
      });
    };

    this.#doEnd = () => {
      historySwipeAnimation?.swipeEndEventReceived();

      this.#doUpdate = () => {};
      this.#doEnd = () => {};
    };
  }

  /**
   * Generator producing the powerset of the input array where the first result
   * is the complete set and the last result (before StopIteration) is empty.
   *
   * @param aArray
   *        Source array containing any number of elements
   * @yield Array that is a subset of the input array from full set to empty
   */
  static *#power(aArray) {
    // Create a bitmask based on the length of the array
    let num = 1 << aArray.length;
    while (--num >= 0) {
      // Only select array elements where the current bit is set
      yield aArray.reduce(function (aPrev, aCurr, aIndex) {
        if (num & (1 << aIndex)) {
          aPrev.push(aCurr);
        }
        return aPrev;
      }, []);
    }
  }

  /**
   * Determine what action to do for the gesture based on which keys are
   * pressed and which commands are set, and execute the command.
   *
   * @param aEvent
   *        The original gesture event to convert into a fake click event
   * @param aGesture
   *        Array of gesture name parts (to be joined by periods)
   * @return Name of the executed command. Returns null if no command is
   *         found.
   */
  #doAction(aEvent, aGesture) {
    let command = GestureSupport.getCommand(aEvent, aGesture);
    return command && this.#doCommand(aEvent, command);
  }

  /**
   * Determine what action to do for the gesture based on which keys are
   * pressed and which commands are set
   *
   * @param aEvent
   *        The original gesture event to convert into a fake click event
   * @param aGesture
   *        Array of gesture name parts (to be joined by periods)
   */
  static getCommand(aEvent, aGesture) {
    // Create an array of pressed keys in a fixed order so that a command for
    // "meta" is preferred over "ctrl" when both buttons are pressed (and a
    // command for both don't exist)
    let keyCombos = [];
    for (let key of ["shift", "alt", "ctrl", "meta"]) {
      if (aEvent[key + "Key"]) {
        keyCombos.push(key);
      }
    }

    // Try each combination of key presses in decreasing order for commands
    for (let subCombo of GestureSupport.#power(keyCombos)) {
      // Convert a gesture and pressed keys into the corresponding command
      // action where the preference has the gesture before "shift" before
      // "alt" before "ctrl" before "meta" all separated by periods
      let command;
      try {
        command = GestureSupport.#getPref(aGesture.concat(subCombo).join("."));
      } catch (e) {}

      if (command) {
        return command;
      }
    }
    return null;
  }

  /**
   * Execute the specified command.
   *
   * @param aEvent
   *        The original gesture event to convert into a fake click event
   * @param aCommand
   *        Name of the command found for the event's keys and gesture.
   */
  #doCommand(aEvent, aCommand) {
    let { document } = this.#window;
    let node = document.getElementById(aCommand);
    if (node) {
      if (node.getAttribute("disabled") != "true") {
        let cmdEvent = document.createEvent("xulcommandevent");
        cmdEvent.initCommandEvent(
          "command",
          true,
          true,
          this.#window,
          0,
          aEvent.ctrlKey,
          aEvent.altKey,
          aEvent.shiftKey,
          aEvent.metaKey,
          0,
          aEvent,
          aEvent.inputSource
        );
        node.dispatchEvent(cmdEvent);
      }
    } else {
      this.#window.goDoCommand(aCommand);
    }
  }

  /**
   * Handle continual motion events.  This function will be set by
   * #setupGesture or #setupSwipeGesture.
   *
   * @param aEvent
   *        The continual motion update event to handle
   */
  #doUpdate = () => {};

  /**
   * Handle gesture end events.  This function will be set by
   * #setupSwipeGesture.
   *
   * @param aEvent
   *        The gesture end event to handle
   */
  #doEnd = () => {};

  /**
   * Convert the swipe gesture into a browser action based on the direction.
   *
   * @param aEvent
   *        The swipe event to handle
   */
  #onSwipe(aEvent) {
    // Figure out which one (and only one) direction was triggered
    for (let dir of ["UP", "RIGHT", "DOWN", "LEFT"]) {
      if (aEvent.direction == aEvent["DIRECTION_" + dir]) {
        this.#coordinateSwipeEventWithAnimation(aEvent, dir);
        break;
      }
    }
  }

  /**
   * Process a swipe event based on the given direction.
   *
   * @param aEvent
   *        The swipe event to handle
   * @param aDir
   *        The direction for the swipe event
   */
  #processSwipeEvent(aEvent, aDir) {
    let dir = aDir.toLowerCase();
    // This is a bit of a hack. Ideally we would like our pref names to not
    // associate a direction (eg left) with a history action (eg back), and
    // instead name them something like HistoryLeft/Right and then intercept
    // that in this file and turn it into the back or forward command, but
    // that involves sending whether we are in LTR or not into #doAction and
    // getCommand and then having them recognize that these command needs to
    // be interpreted differently for rtl/ltr (but not other commands), which
    // seems more brittle (have to keep all the places in sync) and more code.
    // So we'll just live with presenting the wrong semantics in the prefs.
    if (!HistorySwipeAnimation.forWindow(this.#window)?.isLTR) {
      if (dir == "right") {
        dir = "left";
      } else if (dir == "left") {
        dir = "right";
      }
    }
    this.#doAction(aEvent, ["swipe", dir]);
  }

  /**
   * Coordinates the swipe event with the swipe animation, if any.
   * If an animation is currently running, the swipe event will be
   * processed once the animation stops. This will guarantee a fluid
   * motion of the animation.
   *
   * @param aEvent
   *        The swipe event to handle
   * @param aDir
   *        The direction for the swipe event
   */
  #coordinateSwipeEventWithAnimation(aEvent, aDir) {
    HistorySwipeAnimation.forWindow(this.#window)?.stopAnimation();
    this.#processSwipeEvent(aEvent, aDir);
  }

  /**
   * Get a gesture preference or use a default if it doesn't exist
   *
   * @param aPref
   *        Name of the preference to load under the gesture branch
   * @param aDef
   *        Default value if the preference doesn't exist
   */
  static #getPref(aPref, aDef) {
    // Preferences branch under which all gestures preferences are stored
    const branch = "browser.gesture.";

    try {
      // Determine what type of data to load based on default value's type
      let type = typeof aDef;
      let getFunc = "Char";
      if (type == "boolean") {
        getFunc = "Bool";
      } else if (type == "number") {
        getFunc = "Int";
      }
      return Services.prefs["get" + getFunc + "Pref"](branch + aPref);
    } catch (e) {
      return aDef;
    }
  }

  /**
   * Perform rotation for ImageDocuments
   *
   * @param aEvent
   *        The MozRotateGestureUpdate event triggering this call
   */
  rotate(aEvent) {
    let { content } = this.#window;
    if (!this.#window.ImageDocument.isInstance(content.document)) {
      return;
    }

    let contentElement = content.document.body.firstElementChild;
    if (!contentElement) {
      return;
    }
    // If we're currently snapping, cancel that snap
    if (contentElement.classList.contains("completeRotation")) {
      this.#clearCompleteRotation();
    }

    this.#rotation = Math.round(this.#rotation + aEvent.delta);
    contentElement.style.transform = "rotate(" + this.#rotation + "deg)";
    this.#lastRotateDelta = aEvent.delta;
  }

  /**
   * Perform a rotation end for ImageDocuments
   */
  rotateEnd() {
    let { content } = this.#window;
    if (!this.#window.ImageDocument.isInstance(content.document)) {
      return;
    }

    let contentElement = content.document.body.firstElementChild;
    if (!contentElement) {
      return;
    }

    let transitionRotation = 0;

    // The reason that 360 is allowed here is because when rotating between
    // 315 and 360, setting rotate(0deg) will cause it to rotate the wrong
    // direction around--spinning wildly.
    if (this.#rotation <= 45) {
      transitionRotation = 0;
    } else if (this.#rotation > 45 && this.#rotation <= 135) {
      transitionRotation = 90;
    } else if (this.#rotation > 135 && this.#rotation <= 225) {
      transitionRotation = 180;
    } else if (this.#rotation > 225 && this.#rotation <= 315) {
      transitionRotation = 270;
    } else {
      transitionRotation = 360;
    }

    // If we're going fast enough, and we didn't already snap ahead of rotation,
    // then snap ahead of rotation to simulate momentum
    if (
      this.#lastRotateDelta > GestureSupport.#ROTATE_MOMENTUM_THRESHOLD &&
      this.#rotation > transitionRotation
    ) {
      transitionRotation += 90;
    } else if (
      this.#lastRotateDelta < -1 * GestureSupport.#ROTATE_MOMENTUM_THRESHOLD &&
      this.#rotation < transitionRotation
    ) {
      transitionRotation -= 90;
    }

    // Only add the completeRotation class if it is is necessary
    if (transitionRotation != this.#rotation) {
      contentElement.classList.add("completeRotation");
      contentElement.addEventListener(
        "transitionend",
        this.#clearCompleteRotation
      );
    }

    contentElement.style.transform = "rotate(" + transitionRotation + "deg)";
    this.#rotation = transitionRotation;
  }

  /**
   * Gets the current rotation for the ImageDocument
   */
  get #rotation() {
    return this.#currentRotation;
  }

  /**
   * Sets the current rotation for the ImageDocument
   *
   * @param aVal
   *        The new value to take.  Can be any value, but it will be bounded to
   *        0 inclusive to 360 exclusive.
   */
  set #rotation(aVal) {
    this.#currentRotation = aVal % 360;
    if (this.#currentRotation < 0) {
      this.#currentRotation += 360;
    }
  }

  /**
   * When the location/tab changes, need to reload the current rotation for the
   * image
   */
  restoreRotationState() {
    let { content, gMultiProcessBrowser } = this.#window;

    // Bug 1108553 - Cannot rotate images in stand-alone image documents with e10s
    if (gMultiProcessBrowser) {
      return;
    }

    if (!this.#window.ImageDocument.isInstance(content.document)) {
      return;
    }

    let contentElement = content.document.body.firstElementChild;
    let transformValue =
      content.window.getComputedStyle(contentElement).transform;

    if (transformValue == "none") {
      this.#rotation = 0;
      return;
    }

    // transformValue is a rotation matrix--split it and do mathemagic to
    // obtain the real rotation value
    transformValue = transformValue.split("(")[1].split(")")[0].split(",");
    this.#rotation = Math.round(
      Math.atan2(transformValue[1], transformValue[0]) * (180 / Math.PI)
    );
  }

  /**
   * Removes the transition rule by removing the completeRotation class
   */
  #clearCompleteRotation = () => {
    let { content } = this.#window;
    let contentElement =
      content.document &&
      this.#window.ImageDocument.isInstance(content.document) &&
      content.document.body &&
      content.document.body.firstElementChild;
    if (!contentElement) {
      return;
    }
    contentElement.classList.remove("completeRotation");
    contentElement.removeEventListener(
      "transitionend",
      this.#clearCompleteRotation
    );
  };
}

/**
 * History Swipe Animation Support (bug 678392). Each window has its own
 * instance, created by `init`; use `HistorySwipeAnimation.forWindow(window)`
 * to get it.
 */
export class HistorySwipeAnimation {
  static #instances = new WeakMap();

  #window;
  #icon = null;
  #container = null;
  #canGoBack = false;
  #canGoForward = false;
  #lastVisibleBox = null;
  #lastVisibleTranslate = "";
  #translateStartPosition = 0;
  #translateEndPosition = 0;
  #minRadius = -1;
  #maxRadius = -1;

  static #PREFS = [
    "browser.swipe.navigation-icon-start-position",
    "browser.swipe.navigation-icon-end-position",
    "browser.swipe.navigation-icon-min-radius",
    "browser.swipe.navigation-icon-max-radius",
  ];

  active = false;
  isLTR = false;
  _prevBox = null;
  _nextBox = null;
  _isStoppingAnimation = false;

  /**
   * @param {Window} window The browser window that shows the animation.
   */
  constructor(window) {
    this.#window = window;
  }

  /**
   * Initializes the support for history swipe animations, if it is supported
   * by the platform/configuration.
   *
   * @param {Window} window
   */
  static init(window) {
    let instance = new HistorySwipeAnimation(window);
    HistorySwipeAnimation.#instances.set(window, instance);

    let { document } = window;
    instance.isLTR = document.documentElement.matches(":-moz-locale-dir(ltr)");

    if (!instance._isSupported()) {
      return;
    }

    if (
      Services.prefs.getBoolPref(
        "browser.history_swipe_animation.disabled",
        false
      )
    ) {
      return;
    }

    instance.#icon = document.getElementById("swipe-nav-icon");
    instance.#initPrefValues();
    instance.#addPrefObserver();
    instance.active = true;
  }

  /**
   * Uninitializes the support for history swipe animations.
   *
   * @param {Window} window
   */
  static uninit(window) {
    let instance = HistorySwipeAnimation.#instances.get(window);
    if (!instance) {
      return;
    }
    instance.#removePrefObserver();
    instance.active = false;
    instance.isLTR = false;
    instance.#icon = null;
    instance.#removeBoxes();
    HistorySwipeAnimation.#instances.delete(window);
  }

  /**
   * @param {Window} window
   * @returns {HistorySwipeAnimation|undefined}
   */
  static forWindow(window) {
    return HistorySwipeAnimation.#instances.get(window);
  }

  /**
   * Starts the swipe animation.
   *
   * @param aIsVerticalSwipe
   *        Whether we're dealing with a vertical swipe or not.
   */
  startAnimation() {
    // old boxes can still be around (if completing fade out for example), we
    // always want to remove them and recreate them because they can be
    // attached to an old browser stack that's no longer in use.
    this.#removeBoxes();
    this._isStoppingAnimation = false;
    this.#canGoBack = this.canGoBack();
    this.#canGoForward = this.canGoForward();
    if (this.active) {
      this.#addBoxes();
    }
    this.updateAnimation({ event: null, delta: 0 });
  }

  /**
   * Stops the swipe animation.
   */
  stopAnimation() {
    if (!this.isAnimationRunning() || this._isStoppingAnimation) {
      return;
    }

    let box = null;
    let isCancelPath = false;
    if (!this._prevBox.collapsed) {
      box = this._prevBox;
    } else if (!this._nextBox.collapsed) {
      box = this._nextBox;
    } else if (this.#lastVisibleBox) {
      box = this.#lastVisibleBox;
      box.collapsed = false;
      box.style.translate = this.#lastVisibleTranslate;
      isCancelPath = true;
    }
    if (box != null) {
      this._isStoppingAnimation = true;
      box.style.transition = isCancelPath
        ? "opacity 0.2s linear"
        : "opacity 0.35s 0.35s cubic-bezier(.25,.1,0.25,1)";
      box.addEventListener("transitionend", this, true);
      box.style.opacity = 0;
      this.#window.getComputedStyle(box).opacity;
    } else {
      this._isStoppingAnimation = false;
      this.#removeBoxes();
    }
  }

  #swipeCommand(aSwipeUpdate) {
    if (!aSwipeUpdate.event || aSwipeUpdate.delta == 0) {
      return "";
    }
    const direction = aSwipeUpdate.delta < 0 == this.isLTR ? "right" : "left";
    return GestureSupport.getCommand(aSwipeUpdate.event, ["swipe", direction]);
  }

  #willGoBack(aSwipeUpdate) {
    return this.#swipeCommand(aSwipeUpdate) == BACK_COMMAND && this.#canGoBack;
  }

  #willGoForward(aSwipeUpdate) {
    return (
      this.#swipeCommand(aSwipeUpdate) == FORWARD_COMMAND && this.#canGoForward
    );
  }

  /**
   * Updates the animation between two pages in history.
   *
   * @param aSwipeUpdate
   *        An object describing the current state of the swipe gesture:
   *        `event` is the swipe gesture event being processed, if any, and
   *        `delta` is a floating point value that represents the progress of
   *        the gesture. History navigation will be triggered if the absolute
   *        value of `delta` is greater than or equal to 0.25.
   */
  updateAnimation(aSwipeUpdate) {
    if (!this.isAnimationRunning() || this._isStoppingAnimation) {
      return;
    }

    // Convert `aVal` into [0, 1] range.
    // Note that absolute values of 0.25 (or greater) trigger history
    // navigation, hence we multiply the value by 4 here.
    const progress = Math.min(Math.abs(aSwipeUpdate.delta) * 4, 1.0);

    // Compute the icon position based on preferences.
    let translate =
      this.#translateStartPosition +
      progress * (this.#translateEndPosition - this.#translateStartPosition);
    if (!this.isLTR) {
      translate = -translate;
    }

    // Compute the icon radius based on preferences.
    const radius =
      this.#minRadius + progress * (this.#maxRadius - this.#minRadius);
    if (this.#willGoBack(aSwipeUpdate)) {
      this._prevBox.collapsed = false;
      this._nextBox.collapsed = true;
      this._prevBox.style.translate = `${translate}px 0px`;
      if (radius >= 0) {
        this._prevBox
          .querySelectorAll("circle")[1]
          .setAttribute("r", `${radius}`);
      }

      if (Math.abs(aSwipeUpdate.delta) >= 0.25) {
        // If `delta` goes above 0.25, it means history navigation will be
        // triggered once after the user lifts their fingers, it's time to
        // trigger __indicator__ animations by adding `will-navigate` class.
        this._prevBox.querySelector("svg").classList.add("will-navigate");
      } else {
        this._prevBox.querySelector("svg").classList.remove("will-navigate");
      }
    } else if (this.#willGoForward(aSwipeUpdate)) {
      // The intention is to go forward.
      this._nextBox.collapsed = false;
      this._prevBox.collapsed = true;
      this._nextBox.style.translate = `${-translate}px 0px`;
      if (radius >= 0) {
        this._nextBox
          .querySelectorAll("circle")[1]
          .setAttribute("r", `${radius}`);
      }

      if (Math.abs(aSwipeUpdate.delta) >= 0.25) {
        // Same as above "go back" case.
        this._nextBox.querySelector("svg").classList.add("will-navigate");
      } else {
        this._nextBox.querySelector("svg").classList.remove("will-navigate");
      }
    } else {
      // Preserve a fade target for the aVal == 0 cancel-collapse path.
      if (!this._prevBox.collapsed) {
        this.#lastVisibleBox = this._prevBox;
        this.#lastVisibleTranslate = this._prevBox.style.translate;
      } else if (!this._nextBox.collapsed) {
        this.#lastVisibleBox = this._nextBox;
        this.#lastVisibleTranslate = this._nextBox.style.translate;
      }
      this._prevBox.collapsed = true;
      this._nextBox.collapsed = true;
      this._prevBox.style.translate = "none";
      this._nextBox.style.translate = "none";
    }
  }

  /**
   * Checks whether the history swipe animation is currently running or not.
   *
   * @return true if the animation is currently running, false otherwise.
   */
  isAnimationRunning() {
    return Boolean(this.#container);
  }

  /**
   * Checks if there is a page in the browser history to go back to.
   *
   * @return true if there is a previous page in history, false otherwise.
   */
  canGoBack() {
    return this.#window.gBrowser.webNavigation.canGoBack;
  }

  /**
   * Checks if there is a page in the browser history to go forward to.
   *
   * @return true if there is a next page in history, false otherwise.
   */
  canGoForward() {
    return this.#window.gBrowser.webNavigation.canGoForward;
  }

  /**
   * Used to notify the history swipe animation that the OS sent a swipe end
   * event and that we should navigate to the page that the user swiped to, if
   * any. This will also result in the animation overlay to be torn down.
   */
  swipeEndEventReceived() {
    this.stopAnimation();
  }

  /**
   * Checks to see if history swipe animations are supported by this
   * platform/configuration.
   *
   * return true if supported, false otherwise.
   */
  _isSupported() {
    return this.#window.matchMedia("(-moz-swipe-animation-enabled)").matches;
  }

  handleEvent(aEvent) {
    switch (aEvent.type) {
      case "transitionend":
        this.#completeFadeOut();
        break;
    }
  }

  #completeFadeOut() {
    if (!this._isStoppingAnimation) {
      // The animation was restarted in the middle of our stopping fade out
      // tranistion, so don't do anything.
      return;
    }
    this._isStoppingAnimation = false;
    this.#removeBoxes();
  }

  /**
   * Adds the boxes that contain the arrows used during the swipe animation.
   */
  #addBoxes() {
    let browserStack = this.#window.gBrowser
      .getPanel()
      .querySelector(".browserStack");
    this.#container = this.#createElement(
      "historySwipeAnimationContainer",
      "stack"
    );
    browserStack.appendChild(this.#container);

    this._prevBox = this.#createElement(
      "historySwipeAnimationPreviousArrow",
      "box"
    );
    this._prevBox.collapsed = true;
    this.#container.appendChild(this._prevBox);
    let icon = this.#icon.cloneNode(true);
    icon.classList.add("swipe-nav-icon");
    this._prevBox.appendChild(icon);

    this._nextBox = this.#createElement(
      "historySwipeAnimationNextArrow",
      "box"
    );
    this._nextBox.collapsed = true;
    this.#container.appendChild(this._nextBox);
    icon = this.#icon.cloneNode(true);
    icon.classList.add("swipe-nav-icon");
    this._nextBox.appendChild(icon);
  }

  /**
   * Removes the boxes.
   */
  #removeBoxes() {
    this._prevBox = null;
    this._nextBox = null;
    this.#lastVisibleBox = null;
    this.#lastVisibleTranslate = "";
    if (this.#container) {
      this.#container.remove();
    }
    this.#container = null;
  }

  /**
   * Creates an element with a given identifier and tag name.
   *
   * @param aID
   *        An identifier to create the element with.
   * @param aTagName
   *        The name of the tag to create the element for.
   * @return the newly created element.
   */
  #createElement(aID, aTagName) {
    let element = this.#window.document.createXULElement(aTagName);
    element.id = aID;
    return element;
  }

  observe(subj, topic) {
    switch (topic) {
      case "nsPref:changed":
        this.#initPrefValues();
    }
  }

  #initPrefValues() {
    this.#translateStartPosition = Services.prefs.getIntPref(
      "browser.swipe.navigation-icon-start-position",
      0
    );
    this.#translateEndPosition = Services.prefs.getIntPref(
      "browser.swipe.navigation-icon-end-position",
      0
    );
    this.#minRadius = Services.prefs.getIntPref(
      "browser.swipe.navigation-icon-min-radius",
      -1
    );
    this.#maxRadius = Services.prefs.getIntPref(
      "browser.swipe.navigation-icon-max-radius",
      -1
    );
  }

  #addPrefObserver() {
    for (let pref of HistorySwipeAnimation.#PREFS) {
      Services.prefs.addObserver(pref, this);
    }
  }

  #removePrefObserver() {
    for (let pref of HistorySwipeAnimation.#PREFS) {
      Services.prefs.removeObserver(pref, this);
    }
  }
}
