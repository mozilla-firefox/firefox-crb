/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at <http://mozilla.org/MPL/2.0/>. */

/**
 * Redux actions for the editor tabs
 */

import { selectSource } from "./sources/index";

import { getSelectedLocation, getOpenedSources } from "../selectors/index";
import { createLocation } from "../../utils/location";

export function addTab(location) {
  return {
    type: "ADD_TAB",
    location,
  };
}

export function moveTab(url, tabIndex) {
  return {
    type: "MOVE_TAB",
    url,
    tabIndex,
  };
}

export function moveTabBySourceId(sourceId, tabIndex) {
  return {
    type: "MOVE_TAB_BY_SOURCE_ID",
    sourceId,
    tabIndex,
  };
}

export function closeTabForSource(location) {
  return ({ dispatch }) => {
    dispatch(closeTabsForSources([location]));
  };
}

export function closeTabsForSources(locations) {
  return ({ dispatch, getState }) => {
    if (!locations.length) {
      return;
    }

    // If we are removing the tabs for the selected location,
    // we need to select another source
    const newSourceToSelect = getNewSourceToSelect(getState(), locations);

    dispatch({ type: "CLOSE_TABS_FOR_SOURCES", locations });

    dispatch(selectSource(newSourceToSelect));
  };
}

/**
 * Compute the potential new source to select while closing tabs for a given set of sources.
 *
 * @param {object} state
 *        Redux state object.
 * @param {Array<Location>} closedLocations
 *        Ordered list of locations which should be closed.
 *        Should be a consecutive list of tabs matching the order of tabs reducer.
 */
function getNewSourceToSelect(state, closedLocations) {
  let selectedLocation = getSelectedLocation(state);
  // Do not try to select any source if none was selected before
  if (!selectedLocation) {
    return null;
  }
  let selectedSource = selectedLocation.source;

  // When a source is pretty printed, the tab always refer to its minimized/generated source
  if (selectedSource.isPrettyPrinted) {
    selectedSource = selectedSource.generatedSource;
      selectedLocation = createLocation({
      ...selectedLocation,
      source: selectedSource,
    });
  }
  // Keep selecting the same source if we aren't removing the currently selected source
  if (!closedLocations.includes(selectedLocation)) {
    return selectedLocation.source;
  }
  const openedSourceLocations = getOpenedSources(state);
  const selectedLocationIndex = openedSourceLocations.indexOf(selectedLocation);

  // Find the first source **after** the currently selected one, which will still be open and select it
  for (
    let index = selectedLocationIndex + 1;
    index < openedSourceLocations.length;
    index++
  ) {
    const location = openedSourceLocations[index];
    if (!closedLocations.includes(location)) {
      return location;
    }
  }

  // Otherwise find the last source **before** the currently selected one.
  for (let index = selectedLocationIndex - 1; index >= 0; index--) {
    const location = openedSourceLocations[index];
    if (!closedLocations.includes(location)) {
      return location.source;
    }
  }

  // It looks like we removed all the tabs
  return null;
}
