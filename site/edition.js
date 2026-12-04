"use strict";

// What this "How many kidneys?" site prices. To make a sister site ("for a
// Home", "for a Train ride"), change these and nothing else in the branding.
const EDITION = {
  // The sticker beside "How many kidneys?". Also ends the browser tab title.
  tag: "for Fuel",
  // The sticker's colour.
  colour: "#fdae61",
  // The line under the title (hidden on phones).
  tagline: "The UK's only organ-based fuel price index",
  // What search engines show under the link.
  description: "The UK's only organ-based fuel price index. Tap the map to see how many kidneys a tank of fuel will cost you.",
};

// Loaded in <head>, so the tab title, description and colour are set before
// the page first paints. showEdition() fills in the header once it exists.
document.title = `How many kidneys? ${EDITION.tag[0].toUpperCase()}${EDITION.tag.slice(1)}`;
document.querySelector('meta[name="description"]').content = EDITION.description;
document.documentElement.style.setProperty("--edition", EDITION.colour);

function showEdition() {
  for (const el of document.querySelectorAll("[data-edition]")) {
    el.textContent = EDITION[el.dataset.edition];
  }
}
