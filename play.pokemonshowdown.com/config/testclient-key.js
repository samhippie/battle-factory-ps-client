/**
 * Local setup for the test client (testclient-old.html), for use with a local Pokémon Showdown
 * server that has `exports.noguestsecurity = true` in its config/config.js.
 *
 * The test client normally asks the official login server for a token whenever you pick a name,
 * which doesn't work from localhost (it shows a "please copy all the text" box instead). With
 * noguestsecurity on, the local server accepts names without a token, so this skips the login
 * server: "Choose name" just takes the name, and the client remembers it for next time.
 *
 * The test client loads this file (if it exists) before its own scripts. It lives in
 * play.pokemonshowdown.com/config/ because the local client is served from play.pokemonshowdown.com,
 * and is listed in .git/info/exclude so git ignores it.
 */

// A placeholder "test key": without one, the test client pops up a copy/paste box for every
// request it makes to the official site (even for public files like the ladder colors).
var POKEMON_SHOWDOWN_TESTCLIENT_KEY = 'local';

(function () {
	var NAME_KEY = 'localshowdown_name';

	// never talk to the official login server (action.php): accounts aren't used locally
	function blockLoginServer() {
		if (!window.jQuery || !window.jQuery.ajaxPrefilter) return setTimeout(blockLoginServer, 10);
		window.jQuery.ajaxPrefilter(function (options, originalOptions, jqXHR) {
			if (/\/action\.php/.test(options.url || '')) jqXHR.abort();
		});
	}
	blockLoginServer();

	function install() {
		// the client's own `Storage` (not the browser's) has whenAppLoaded; wait for it
		if (!window.Storage || !window.Storage.whenAppLoaded) return setTimeout(install, 10);
		window.Storage.whenAppLoaded(function (app) {
			var user = app.user;

			// normally: ask the login server who we are. Instead: reuse the last name picked here, if any
			user.receiveChallstr = function (challstr) {
				if (!challstr) return;
				this.challstr = challstr;
				this.loaded = true;
				app.topbar.updateUserbar();
				var saved = window.localStorage.getItem(NAME_KEY);
				if (saved) this.rename(saved);
			};

			// normally: get a signed token from the login server. Instead: ask the local server directly
			user.rename = function (name) {
				name = String(name).replace(/[|,;]+/g, '').trim();
				if (!toUserid(name)) {
					app.addPopupMessage("Usernames must contain at least one letter.");
					return;
				}
				window.localStorage.setItem(NAME_KEY, name);
				app.trigger('loggedin');
				app.send('/trn ' + name + ',0,');
			};
		});
	}
	install();
})();
