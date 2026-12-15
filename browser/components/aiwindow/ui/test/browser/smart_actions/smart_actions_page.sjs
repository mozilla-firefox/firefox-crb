/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// A page declaring the item its ?kind names, with a part far down to jump to.
// The other kinds declare something the toolbar has no actions for.
const ITEMS = {
  recipe: {
    "@type": "Recipe",
    name: "Chili",
    recipeIngredient: ["2 cups dried pinto beans"],
    recipeInstructions: [
      { "@type": "HowToStep", text: "Simmer the beans.", url: "#steps" },
    ],
  },
  "recipe-without-anchors": {
    "@type": "Recipe",
    name: "Stew",
    recipeIngredient: ["2 cups dried pinto beans"],
    recipeInstructions: [{ "@type": "HowToStep", text: "Simmer the beans." }],
  },
  live: {
    "@type": "LiveBlogPosting",
    headline: "Election night",
  },
  "two-recipes": {
    "@graph": [
      { "@type": "Recipe", name: "Chili" },
      { "@type": "Recipe", name: "Stew" },
    ],
  },
};

// A block that isn't JSON, which the page's metadata leaves out.
const BROKEN = `{ "@type": "Recipe", "name": `;

function handleRequest(request, response) {
  const kind = new URLSearchParams(request.queryString).get("kind");
  response.setHeader("Content-Type", "text/html; charset=utf-8", false);
  response.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${kind}</title>
  <script type="application/ld+json">${
    kind == "broken"
      ? BROKEN
      : JSON.stringify({ "@context": "https://schema.org", ...ITEMS[kind] })
  }</script>
</head>
<body>
  <div style="height: 5000px"></div>
  <h2 id="steps">Steps</h2>
  <p>2 cups dried pinto beans</p>
</body>
</html>`);
}
