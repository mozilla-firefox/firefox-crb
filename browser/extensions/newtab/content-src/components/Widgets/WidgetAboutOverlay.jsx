/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { useEffect, useId, useRef } from "react";
import { focusOnceRendered } from "../../lib/utils";

export const OPEN_ABOUT_OVERLAY_SELECTOR = "dialog.widget-about-overlay[open]";

export function WidgetAboutOverlay({
  description,
  installDate,
  updateDate,
  onClose,
}) {
  const overlayRef = useRef(null);
  const closeRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    overlayRef.current.showModal();
    // The scrolling body would otherwise take the overlay's initial focus.
    focusOnceRendered(closeRef.current);
  }, []);

  return (
    <dialog
      className="widget-about-overlay"
      ref={overlayRef}
      // eslint-disable-next-line react/no-unknown-property
      closedby="any"
      aria-labelledby={titleId}
      onClose={onClose}
    >
      <header className="widget-about-overlay-header">
        <img
          className="widget-about-overlay-icon"
          src="chrome://newtab/content/data/content/assets/sparkles-16.svg"
          alt=""
        />
        {/* eslint-disable-next-line jsx-a11y-x/heading-has-content */}
        <h2
          className="widget-about-overlay-title"
          id={titleId}
          data-l10n-id="newtab-widget-about-title"
        />
      </header>
      <div className="widget-about-overlay-body" role="document">
        <dl className="widget-about-overlay-details">
          {Number.isFinite(installDate) && (
            <div className="widget-about-overlay-row">
              <dt
                className="widget-about-overlay-label"
                data-l10n-id="newtab-widget-about-created-label"
              />
              <dd
                className="widget-about-overlay-value"
                data-l10n-id="newtab-widget-about-created-date"
                data-l10n-args={JSON.stringify({ date: installDate })}
              />
            </div>
          )}
          {Number.isFinite(updateDate) && (
            <div className="widget-about-overlay-row">
              <dt
                className="widget-about-overlay-label"
                data-l10n-id="newtab-widget-about-updated-label"
              />
              <dd
                className="widget-about-overlay-value"
                data-l10n-id="newtab-widget-about-updated-date"
                data-l10n-args={JSON.stringify({ date: updateDate })}
              />
            </div>
          )}
          {description && (
            <div className="widget-about-overlay-row widget-about-overlay-description">
              <dt
                className="widget-about-overlay-label"
                data-l10n-id="newtab-widget-about-description-label"
              />
              <dd className="widget-about-overlay-value">
                <q dir="auto">{description}</q>
              </dd>
            </div>
          )}
        </dl>
      </div>
      <footer className="widget-about-overlay-footer">
        <p
          className="widget-about-overlay-note"
          data-l10n-id="newtab-widget-about-ai-note"
        />
        <div className="widget-about-overlay-buttons">
          <moz-button
            ref={closeRef}
            type="primary"
            data-l10n-id="newtab-widget-about-close-button"
            onClick={() => overlayRef.current.close()}
          />
        </div>
      </footer>
    </dialog>
  );
}
