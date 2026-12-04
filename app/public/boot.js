// A classic script in the head, so it runs before the first paint: on an invite link the home page written
// in index.html must not flash before app.js draws the group. style.css hides it, show() in app.js undoes that.
if (location.hash.length > 2) document.documentElement.classList.add('away');
