// Dashboard controller for the Emby Guide config page. Loaded by the web
// client via data-controller="__plugin/embyguidejs"; the view manager mixes
// in BaseView (the factory deliberately defines no onResume/onPause).
define(['emby-input', 'emby-button', 'emby-checkbox'], function () {
    'use strict';

    var pluginId = 'b7c0f9a4-2f6e-4d8a-9b1e-6f3a8c2d5e71';
    var categories = [
        { key: 'LibraryMovies', label: 'Movies channel' },
        { key: 'LibraryTv', label: 'TV channel' },
        { key: 'LibraryAnime', label: 'Anime channel' },
        { key: 'LibraryStandup', label: 'Stand Up channel' },
        { key: 'LibraryTheatre', label: 'Theatre channel' },
    ];

    function splitNames(value) {
        return (value || '').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
    }

    function escapeHtml(s) {
        return s.replace(/[&<>"]/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
        });
    }

    function renderPickers(view, config, folderNames) {
        var html = categories.map(function (cat) {
            var selected = splitNames(config[cat.key]);
            // Keep configured names whose library no longer exists visible, so
            // saving other settings never silently drops them.
            var missing = selected.filter(function (name) {
                return folderNames.indexOf(name) === -1;
            });
            var options = folderNames.concat(missing).map(function (name) {
                var isMissing = missing.indexOf(name) !== -1;
                return '<label class="checkboxContainer">' +
                    '<input is="emby-checkbox" type="checkbox" data-category="' + cat.key + '" data-library="' + escapeHtml(name) + '"' +
                    (selected.indexOf(name) !== -1 ? ' checked' : '') + ' />' +
                    '<span>' + escapeHtml(name) + (isMissing ? ' (not found on this server)' : '') + '</span>' +
                    '</label>';
            }).join('');
            return '<div class="verticalSection" style="margin-bottom:1.5em;">' +
                '<h4 style="margin:0 0 .4em;">' + cat.label + '</h4>' + options + '</div>';
        }).join('');
        view.querySelector('#libraryPickers').innerHTML = html;
    }

    function pickedNames(view, key) {
        return Array.prototype.slice
            .call(view.querySelectorAll('input[data-category="' + key + '"]'))
            .filter(function (cb) { return cb.checked; })
            .map(function (cb) { return cb.getAttribute('data-library'); });
    }

    function load(view) {
        return Promise.all([
            ApiClient.getPluginConfiguration(pluginId),
            ApiClient.getJSON(ApiClient.getUrl('Library/VirtualFolders')),
        ]).then(function (results) {
            var config = results[0];
            var folderNames = results[1].map(function (f) { return f.Name; }).filter(Boolean);
            view.querySelector('#txtTimeZone').value = config.ScheduleTimeZone || '';
            view.querySelector('#chkFollower').checked = config.FollowerEnabled !== false;
            view.querySelector('#txtSavedMax').value = config.SavedMaxPerUser || 5;
            renderPickers(view, config, folderNames);
        });
    }

    function save(view) {
        return ApiClient.getPluginConfiguration(pluginId).then(function (config) {
            config.ScheduleTimeZone = view.querySelector('#txtTimeZone').value || null;
            config.FollowerEnabled = view.querySelector('#chkFollower').checked;
            config.SavedMaxPerUser = parseInt(view.querySelector('#txtSavedMax').value, 10) || 5;
            categories.forEach(function (cat) {
                config[cat.key] = pickedNames(view, cat.key).join(', ');
            });
            return ApiClient.updatePluginConfiguration(pluginId, config).then(function (result) {
                if (window.Dashboard && Dashboard.processPluginConfigurationUpdateResult) {
                    Dashboard.processPluginConfigurationUpdateResult(result);
                }
            });
        });
    }

    function EmbyGuideConfigView(view, params) {
        view.querySelector('.embyGuideConfigForm').addEventListener('submit', function (e) {
            e.preventDefault();
            save(view);
            return false;
        });
        load(view);
    }

    return EmbyGuideConfigView;
});
