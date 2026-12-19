if (typeof browser === "undefined") {
  var browser = chrome;
}

const HANDLE_DOM_MUTATIONS_THROTTLE_MS = 100;
let domMutationsAreThrottled = false;
let hasUnseenDomMutations = false;

const API_RETRY_DELAY = 5000;
const MAX_RETRIES_PER_THUMBNAIL = 10;
let isPendingApiRetry = false;
let thumbnailsToRetry = [];

let curTheme = 0;
const THEME_MODERN = 1;
const THEME_CLASSIC = 2;
const THEME_GAMING = 3;
const THEME_MOBILE = 4;
const NUM_THEMES = 4;

const ADD_RATING_BAR_TO_SHORTS = false;
const VIDEO_CARD_SELECTOR =
  'ytd-rich-item-renderer, yt-lockup-view-model, ytd-grid-video-renderer, ytd-video-renderer, ytm-media-item';

const isDarkTheme = getComputedStyle(document.body).getPropertyValue('--yt-spec-general-background-a') === ' #181818';

const THUMBNAIL_SELECTORS = [];
THUMBNAIL_SELECTORS[THEME_MODERN] =
  'a#thumbnail[href], a.yt-lockup-view-model__content-image[href], a.ytLockupViewModelContentImage[href], a[href*="/watch?v="], a[href*="/shorts/"]';
THUMBNAIL_SELECTORS[THEME_CLASSIC] = '.video-thumb:not(.yt-thumb-20):not(.yt-thumb-27):not(.yt-thumb-32):not(.yt-thumb-36):not(.yt-thumb-48):not(.yt-thumb-64), .thumb-wrapper, .pl-header-thumb';
THUMBNAIL_SELECTORS[THEME_GAMING] = 'ytg-thumbnail:not([avatar]):not(.avatar):not(.ytg-user-avatar):not(.ytg-box-art):not(.ytg-compact-gaming-event-renderer):not(.ytg-playlist-header-renderer)';
THUMBNAIL_SELECTORS[THEME_MOBILE] = 'a.media-item-thumbnail-container, a.compact-media-item-image, a.video-card-image';

const THUMBNAIL_SELECTOR_VIDEOWALL = 'a.ytp-videowall-still';

const DEFAULT_USER_SETTINGS = {
  showMetadata: true,
  filterHideWatched: false,
  filterMinScore: 0,
};
let userSettings = DEFAULT_USER_SETTINGS;

let lastUrl = location.href;

function injectFilterMenu() {
  if (!window.location.href.includes('/videos') && !window.location.href.includes('/shorts') && !window.location.href.includes('/streams')) {
    $('#ytrb-filter-menu').remove();
    return;
  }

  if (lastUrl !== location.href) {
    lastUrl = location.href;
    userSettings.filterMinScore = 0;
    $('#ytrb-min-score').val('');
    applyFilters();
  }

  const chipBar = $('ytd-feed-filter-chip-bar-renderer').first();
  const grid = $('ytd-rich-grid-renderer').first();
  const target = chipBar.length ? chipBar : grid;

  if (target.length && !$('#ytrb-filter-menu').length) {
    userSettings.filterMinScore = 0;

    const menuHtml = `
      <div id="ytrb-filter-menu" style="display: flex; gap: 15px; padding: 0 10px; align-items: center; color: var(--yt-spec-text-primary); margin-left: auto;">
        <label style="display: flex; align-items: center; cursor: pointer; white-space: nowrap;">
          <input type="checkbox" id="ytrb-hide-watched" ${userSettings.filterHideWatched ? 'checked' : ''} style="margin-right: 8px;">
          Hide Watched
        </label>
        <label style="display: flex; align-items: center; cursor: pointer; white-space: nowrap;">
          Min Likes/1k:
          <input type="number" id="ytrb-min-score" value="" placeholder="No limit" style="margin-left: 8px; padding: 4px; border-radius: 4px; border: 1px solid var(--yt-spec-10-percent-layer); background: transparent; color: inherit; width: 70px;">
        </label>
      </div>
    `;

    if (chipBar.length) {
      target.css({
        'display': 'flex',
        'align-items': 'center',
        'flex-direction': 'row'
      });
      target.append(menuHtml);
    } else {
      grid.before(menuHtml);
      $('#ytrb-filter-menu').css('margin-bottom', '10px');
    }

    $('#ytrb-hide-watched').on('change', function () {
      userSettings.filterHideWatched = this.checked;
      applyFilters();
    });

    $('#ytrb-min-score').on('input', function () {
      const val = parseFloat(this.value) || 0;
      userSettings.filterMinScore = val;
      applyFilters();
    });
  }
}

function applyFilters() {
  if (!window.location.href.includes('/videos') && !window.location.href.includes('/shorts') && !window.location.href.includes('/streams')) {
    return;
  }

  $(VIDEO_CARD_SELECTOR).each(function () {
    const container = $(this);
    if (container.is('yt-lockup-view-model') && container.closest('ytd-rich-item-renderer').length) {
      return;
    }

    const thumbnails = container.find(THUMBNAIL_SELECTORS[curTheme] || 'a#thumbnail');
    const scoredThumbnail = container.find('[data-ytrb-score]').first();
    const thumbnail = scoredThumbnail.length ? scoredThumbnail : thumbnails.first();

    if (!thumbnail.length) return;

    let shouldHide = false;

    if (userSettings.filterHideWatched) {
      const watchPercentage = getWatchPercentage(thumbnail);
      if (watchPercentage > 80) {
        shouldHide = true;
      }
    }

    if (!shouldHide && userSettings.filterMinScore > 0) {
      const score = parseFloat(thumbnail.attr('data-ytrb-score'));
      if (!isNaN(score) && score < userSettings.filterMinScore) {
        shouldHide = true;
      }
    }

    if (shouldHide) {
      container.hide();
    } else {
      container.show();
    }
  });
}

function ratingToPercentage(rating) {
  if (rating === 1) {
    return (100).toLocaleString() + '%';
  }
  return (
    (Math.floor(rating * 1000) / 10).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + '%'
  );
}

function getMetadataHtml(videoData, likesPer1k, isWatched) {
  let scoreHtml = '';
  if (likesPer1k !== null) {
    scoreHtml = '<span class="ytrb-score">' + Math.round(likesPer1k).toLocaleString() + '</span>';
  }

  let watchedHtml = '';
  if (isWatched) {
    watchedHtml = ' <span style="color: #4CAF50; margin-left: 4px;" title="Watched">✓</span>';
  }

  return (
    '<span class="style-scope ytd-video-meta-block ytd-grid-video-renderer ytrb-percentage">' +
    scoreHtml +
    watchedHtml +
    '</span>'
  );
}

function getNewThumbnails() {
  let thumbnails = [];
  if (curTheme) {
    thumbnails = $(THUMBNAIL_SELECTORS[curTheme]);
  } else {
    for (let i = 1; i <= NUM_THEMES; i++) {
      thumbnails = $(THUMBNAIL_SELECTORS[i]);
      if (thumbnails.length) {
        curTheme = i;
        break;
      }
    }
  }
  thumbnails = $.merge(thumbnails, $(THUMBNAIL_SELECTOR_VIDEOWALL));
  return thumbnails;
}

function getThumbnailsAndIds(thumbnails) {
  const thumbnailsAndVideoIds = [];
  $(thumbnails).each(function (_, thumbnail) {
    let url;
    if (curTheme === THEME_MODERN) {
      url = $(thumbnail).attr('href');
    } else if (curTheme === THEME_CLASSIC) {
      url =
        $(thumbnail).attr('href') ||
        $(thumbnail).parent().attr('href') ||
        $(thumbnail).parent().parent().attr('href') ||
        $(thumbnail).children(':first').attr('href') ||
        $(thumbnail).children(':first').next().attr('href');
    } else if (curTheme === THEME_GAMING) {
      url =
        $(thumbnail).attr('href') ||
        $(thumbnail).parent().parent().attr('href') ||
        $(thumbnail).parent().parent().parent().attr('href');

      if (!$(thumbnail).is('a')) {
        thumbnail = $(thumbnail).parent();
      }
    } else if (curTheme === THEME_MOBILE) {
      url = $(thumbnail).attr('href');
      const firstChild = $(thumbnail).children(':first')[0];
      if ($(firstChild).is('.video-thumbnail-container-compact')) {
        thumbnail = firstChild;
      }
    } else {
      url = $(thumbnail).attr('href');
    }

    if (!url) {
      return true;
    }

    const previousUrl = $(thumbnail).attr('data-ytrb-url');
    if (previousUrl) {
      if (previousUrl === url) {
        if (curTheme === THEME_MOBILE) {
          if ($(thumbnail).children().last().is('ytrb-bar')) {
            return true;
          }
        } else {
          return true;
        }
      } else {
        $(thumbnail).children('ytrb-bar').remove();
        $(thumbnail).removeAttr('data-ytrb-retries');
        $(thumbnail).removeAttr('data-ytrb-score');
      }
    }

    $(thumbnail).attr('data-ytrb-url', url);

    const match =
      url.match(/.*[?&]v=([^&]+).*/) ||
      (ADD_RATING_BAR_TO_SHORTS && url.match(/^\/shorts\/(.+)$/));
    if (match) {
      const id = match[1];
      thumbnailsAndVideoIds.push([thumbnail, id]);
    }
  });
  return thumbnailsAndVideoIds;
}

function getVideoDataObject(likes, dislikes, viewCount) {
  const total = likes + dislikes;
  const rating = total ? likes / total : null;
  return {
    likes: likes,
    dislikes: dislikes,
    total: total,
    rating: rating,
    viewCount: viewCount,
  };
}

function retryProcessingThumbnailInTheFuture(thumbnail) {
  thumbnailsToRetry.push(thumbnail);
  if (!isPendingApiRetry) {
    isPendingApiRetry = true;
    setTimeout(() => {
      isPendingApiRetry = false;
      thumbnailsToRetry.forEach((thumbnail) => {
        const retriesAttr = $(thumbnail).attr('data-ytrb-retries');
        const retriesNum = retriesAttr ? Number.parseInt(retriesAttr, 10) : 0;
        if (retriesNum < MAX_RETRIES_PER_THUMBNAIL) {
          $(thumbnail).attr('data-ytrb-retries', retriesNum + 1);
          $(thumbnail).removeAttr('data-ytrb-url');
          hasUnseenDomMutations = true;
        }
      });
      thumbnailsToRetry = [];
      handleDomMutations();
    }, API_RETRY_DELAY);
  }
}

function getVideoData(thumbnail, videoId) {
  return new Promise((resolve) => {
    try {
      // Check if runtime is still available (extension context may be invalidated)
      if (!browser || !browser.runtime) {
        retryProcessingThumbnailInTheFuture(thumbnail);
        resolve(null);
        return;
      }

      const messageHandler = (likesData) => {
        try {
          // Check for lastError to handle disconnected ports or other messaging errors
          if (browser.runtime.lastError || !likesData) {
            retryProcessingThumbnailInTheFuture(thumbnail);
            resolve(null);
          } else {
            resolve(getVideoDataObject(likesData.likes, likesData.dislikes, likesData.viewCount));
          }
        } catch (err) {
          // Callback error handling
          retryProcessingThumbnailInTheFuture(thumbnail);
          resolve(null);
        }
      };

      browser.runtime.sendMessage({ query: 'videoApiRequest', videoId: videoId }, messageHandler);
    } catch (err) {
      // Extension context invalidated or other error - retry later
      retryProcessingThumbnailInTheFuture(thumbnail);
      resolve(null);
    }
  });
}

function getWatchPercentage(thumbnail) {
  // New YouTube UI: Look for yt-thumbnail-overlay-progress-bar-view-model
  let progressSegment = $(thumbnail).find('yt-thumbnail-overlay-progress-bar-view-model .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment');
  if (progressSegment.length) {
    const width = progressSegment[0].style.width;
    if (width && width.endsWith('%')) {
      return parseFloat(width);
    }
  }

  // Old YouTube UI: Look for ytd-thumbnail-overlay-resume-playback-renderer
  let progressBar = $(thumbnail).find('ytd-thumbnail-overlay-resume-playback-renderer #progress');
  if (progressBar.length) {
    const width = progressBar[0].style.width;
    if (width && width.endsWith('%')) {
      return parseFloat(width);
    }
  }

  return 0;
}

function addVideoMetadata(thumbnail, videoData) {
  if (
    videoData.rating == null ||
    (videoData.likes === 0 && videoData.dislikes >= 10)
  ) {
    console.log('[YTRB] Invalid video data');
    return;
  }

  let likesPer1k = null;
  if (videoData.viewCount && videoData.viewCount > 0) {
    likesPer1k = (videoData.likes / videoData.viewCount) * 1000;
    $(thumbnail).attr('data-ytrb-score', likesPer1k);
  } else {
    $(thumbnail).removeAttr('data-ytrb-score');
  }

  const container = $(thumbnail).closest(
    '.ytd-rich-item-renderer, ' +
    'yt-lockup-view-model, ' +
    '.ytd-grid-renderer, ' +
    '.ytd-expanded-shelf-contents-renderer, ' +
    '.yt-horizontal-list-renderer, ' +
    '.ytd-item-section-renderer, ' +
    '.ytd-horizontal-card-list-renderer, ' +
    '.ytd-playlist-video-list-renderer, ' +
    'ytd-video-renderer',
  );

  if (!container.length) {
    console.log('[YTRB] No container found');
    return;
  }

  const watchPercentage = getWatchPercentage(thumbnail);
  const isWatched = watchPercentage > 90;
  const metadataHtml = getMetadataHtml(videoData, likesPer1k, isWatched);

  // Remove existing metadata if any
  container.find('.ytrb-percentage').remove();
  container.find('.ytrb-percentage-separator').remove();
  container.find('.ytrb-lockup-score-row').remove();

  const lockupMetadataRow = container.find(
    '.ytContentMetadataViewModelMetadataRow, .yt-content-metadata-view-model__metadata-row',
  ).last();

  if (lockupMetadataRow.length) {
    lockupMetadataRow.append(metadataHtml);
    return;
  }

  const lockupTextContainer = container.find(
    '.ytLockupMetadataViewModelTextContainer, .yt-lockup-metadata-view-model__text-container',
  ).last();

  if (lockupTextContainer.length) {
    lockupTextContainer.append(metadataHtml);
    return;
  }

  // Strategy 1: Try to inject into existing metadata-line or meta-block
  let metadataLine = container.find('#metadata-line').last();
  if (!metadataLine.length) {
    metadataLine = container.find('ytd-video-meta-block').last();
  }

  if (metadataLine.length) {
    console.log('[YTRB] Found metadata-line via strategy 1');
    const lastSpan = metadataLine.children('span').last();
    if (lastSpan.length) {
      lastSpan.after(metadataHtml);
    } else {
      metadataLine.append(metadataHtml);
    }
    return;
  }

  // Strategy 2: Find the last span/div that looks like metadata and append after it
  const lastTextSpan = container.find('span').filter(function () {
    const text = $(this).text().trim();
    // Look for views, ago, channel names, or any reasonable metadata
    return text.match(/(views|watched|ago|by|^[A-Z][\w\s]*$|^\d+[KMB]?$)/i) && text.length < 100;
  }).last();

  if (lastTextSpan.length) {
    console.log('[YTRB] Found metadata-like span via strategy 2');
    lastTextSpan.after(metadataHtml);
    return;
  }

  // Strategy 3: Try to find the info section and inject there
  const infoSection = container.find('div').filter(function () {
    return $(this).attr('id') && $(this).attr('id').includes('info');
  }).last();

  if (infoSection.length) {
    console.log('[YTRB] Found info section via strategy 3');
    infoSection.append(metadataHtml);
    return;
  }

  // Strategy 4: Just inject before the thumbnail ends (fallback)
  console.log('[YTRB] Using fallback strategy 4');
  container.find('ytd-video-renderer, ytd-grid-video-renderer, .yt-simple-endpoint').first().after(
    '<div style="padding: 8px 0;">' + metadataHtml + '</div>'
  );
}

function updateColors() {
  const scores = [];
  const items = [];

  $(THUMBNAIL_SELECTORS[curTheme] || 'a#thumbnail').each(function () {
    const thumbnail = $(this);
    const score = parseFloat(thumbnail.attr('data-ytrb-score'));
    if (!isNaN(score)) {
      scores.push(score);
      items.push({ thumbnail, score });
    }
  });

  if (scores.length === 0) return;

  const sum = scores.reduce((a, b) => a + b, 0);
  const avg = sum / scores.length;

  items.forEach(({ thumbnail, score }) => {
    const container = thumbnail.closest('ytd-rich-item-renderer, yt-lockup-view-model, ytd-grid-video-renderer, ytm-media-item');
    const scoreSpan = container.find('.ytrb-score');

    if (scoreSpan.length) {
      const ratio = avg > 0 ? score / avg : 1;
      let bgColor;

      if (ratio < 1) {
        const progress = Math.max(0, Math.min(1, (ratio - 0.8) / 0.2));
        bgColor = interpolateColor('#FF5252', '#606060', progress);
      } else {
        const progress = Math.max(0, Math.min(1, (ratio - 1) / 0.2));
        bgColor = interpolateColor('#606060', '#4CAF50', progress);
      }

      scoreSpan.css({
        'background-color': bgColor,
        'color': 'white',
        'padding': '3px 8px',
        'border-radius': '4px',
        'font-weight': '550',
        'font-size': '12px',
        'margin-left': '4px',
        'display': 'inline-block'
      });
    }
  });
}

function interpolateColor(startColor, endColor, amount) {
  const start = startColor.match(/\w\w/g).map((channel) => parseInt(channel, 16));
  const end = endColor.match(/\w\w/g).map((channel) => parseInt(channel, 16));
  const channels = start.map((channel, index) =>
    Math.round(channel + (end[index] - channel) * amount),
  );
  return `rgb(${channels.join(', ')})`;
}

function processNewThumbnails() {
  const thumbnails = getNewThumbnails();
  const thumbnailsAndVideoIds = getThumbnailsAndIds(thumbnails);

  console.log('[YTRB] Found thumbnails:', thumbnailsAndVideoIds.length, 'Theme:', curTheme);

  const promises = [];
  for (const [thumbnail, videoId] of thumbnailsAndVideoIds) {
    const p = getVideoData(thumbnail, videoId).then((videoData) => {
      if (videoData !== null) {
        console.log('[YTRB] Got video data for', videoId, ':', videoData);
        if (userSettings.showMetadata) {
          addVideoMetadata(thumbnail, videoData);
        }
      } else {
        console.log('[YTRB] No video data for', videoId);
      }
    });
    promises.push(p);
  }

  Promise.all(promises).then(() => {
    console.log('[YTRB] All metadata processed');
    updateColors();
    applyFilters();
  });

  injectFilterMenu();
}

function handleDomMutations() {
  if (domMutationsAreThrottled) {
    hasUnseenDomMutations = true;
  } else {
    domMutationsAreThrottled = true;

    if (userSettings.showMetadata) {
      processNewThumbnails();
    } else {
      // Apply filters even if metadata is not shown
      applyFilters();
      injectFilterMenu();
    }

    hasUnseenDomMutations = false;

    setTimeout(function () {
      domMutationsAreThrottled = false;
      if (hasUnseenDomMutations) {
        handleDomMutations();
      }
    }, HANDLE_DOM_MUTATIONS_THROTTLE_MS);
  }
}

const mutationObserver = new MutationObserver(handleDomMutations);

browser.storage.sync.get(DEFAULT_USER_SETTINGS).then((storedSettings) => {
  if (storedSettings) {
    userSettings = storedSettings;
  }

  handleDomMutations();
  mutationObserver.observe(document.body, { childList: true, subtree: true });
});
