// Shared early theme selection: avoid a theme flash in either workspace mode.
(function () {
        try {
          var q = new URLSearchParams(location.search).get('style');
          var saved = localStorage.getItem('gitty-style');
          var style = q === 'bauhaus' ? 'bauhaus' : q === 'default' ? 'default' : saved === 'bauhaus' ? 'bauhaus' : 'default';
          document.documentElement.dataset.style = style;
          document.getElementById('theme-default').media = style === 'bauhaus' ? 'not all' : 'all';
          document.getElementById('theme-bauhaus').media = style === 'bauhaus' ? 'all' : 'not all';
        } catch (e) {}
      })();
