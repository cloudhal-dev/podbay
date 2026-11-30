// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Room for a finger (#52). On a phone (below `md`, 768px) the area that takes a press around a
 * small control grows to 44 by 44 px, and the control is drawn as it was: the area is the
 * control's own `::after`, which a press on it reaches as a press on the control. Kumo's box
 * already has one (40 by 32), and its button none. A row that holds such controls leaves
 * room between them, so no two areas meet. On a wider screen nothing changes.
 */

/** Kumo's small square button (26 px): 9 px more on every side. */
export const TOUCH_SMALL_BUTTON = "max-md:relative max-md:after:absolute max-md:after:-inset-2.25";

/** Kumo's box (16 px): 14 px more on every side, in place of its own area. */
export const TOUCH_BOX = "max-md:after:-inset-x-3.5 max-md:after:-inset-y-3.5";

/**
 * Between two small buttons of a row on a phone: 20 px, so their 44-px areas stand 2 px apart.
 * At 18 they would just meet, and a box at a fraction of a pixel lets one area reach over the
 * other (CI run 46216608039: the right edge of Back's area reached Archive).
 */
export const TOUCH_ROW_GAP = "max-md:gap-5";
