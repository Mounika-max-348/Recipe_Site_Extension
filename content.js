// Main content script for NutriCanada Community Feedback
// Detects Canada Food Guide recipe pages and injects the feedback section.
//
// Identity model: ratings stay fully anonymous. Comments and replies
// carry a username - just a display name typed once and cached in
// chrome.storage.local. There is no account, password, or server-side
// user record; it's purely a label shown next to what someone wrote.

const INITIAL_COMMENTS_SHOWN = 5;

let currentUsername = null;
let commentsExpanded = false;          // reset on every refresh (new page load)
const likedThisSession = new Set();    // comment ids liked during this tab session
const expandedReplies = new Set();     // comment ids whose replies are shown

// Deterministic avatar color per name, so the same person always gets
// the same color across comments/replies (like YouTube/Instagram avatars).
const AVATAR_PALETTE = [
  '#E1306C', '#F58529', '#5851DB', '#228B22',
  '#0095F6', '#FD1D1D', '#8A3AB9', '#00838F'
];

function avatarColor(name) {
  const str = String(name || '?');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) & 0xffffffff;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function initials(name) {
  const str = String(name || '?').trim();
  if (!str) return '?';
  const parts = str.split(/\s+/);
  const first = parts[0][0] || '';
  const second = parts.length > 1 ? (parts[1][0] || '') : '';
  return (first + second).toUpperCase();
}

// "just now" / "5m" / "3h" / "2d" / falls back to a short date after a month
function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const then = new Date(isoString).getTime();
  if (Number.isNaN(then)) return '';
  const diffSec = Math.floor((Date.now() - then) / 1000);

  if (diffSec < 30) return 'just now';
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  const diffWeek = Math.floor(diffDay / 7);
  if (diffWeek < 5) return `${diffWeek}w`;
  return new Date(isoString).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function avatarHTML(name, { small = false } = {}) {
  const cls = small ? 'nutricanada-avatar nutricanada-avatar-sm' : 'nutricanada-avatar';
  return `<div class="${cls}" style="background-color:${avatarColor(name)}">${escapeHtml(initials(name))}</div>`;
}

// Initialize the extension
async function initializeExtension() {
  if (!isRecipePage()) {
    return;
  }
  currentUsername = await RecipeStorage.getUsername();
  await injectFeedbackSection();
}

// Detect if the current page is a Canada Food Guide recipe page.
function isRecipePage() {
  const url = new URL(window.location.href);

  if (url.hostname !== 'www.canada.ca') {
    return false;
  }

  const recipePathPattern = new RegExp(
    '^/(' +
      'en/health-canada/services/food-guide/eating-support/kitchen/recipes/[^/]+\\.html' +
      '|' +
      'fr/sante-canada/services/guide-alimentaire/manger-favoriser/cuisine/recettes/[^/]+\\.html' +
    ')$',
    'i'
  );

  if (!recipePathPattern.test(url.pathname)) {
    return false;
  }

  const hasRecipeContent =
    document.querySelector('h1') &&
    Array.from(document.querySelectorAll('h2')).some(h =>
      /ingredients|directions|ingr[ée]dients|pr[ée]paration/i.test(h.textContent)
    );

  return !!hasRecipeContent;
}

function findFooter() {
  const footerSelectors = [
    '#wb-info',
    'gcds-footer',
    'footer[role="contentinfo"]',
    'footer.gc-footer',
    'footer'
  ];

  for (const selector of footerSelectors) {
    const el = document.querySelector(selector);
    if (el) return el;
  }
  return null;
}

function getFallbackInjectionPoint() {
  const candidates = [
    document.querySelector('main'),
    document.querySelector('[role="main"]'),
    document.querySelector('.content'),
    document.querySelector('.main-content'),
    document.querySelector('article'),
    document.querySelector('.recipe'),
    document.body
  ];

  for (const element of candidates) {
    if (element && element.offsetHeight > 100) {
      return element;
    }
  }
  return document.body;
}

function insertContainer(container) {
  const footer = findFooter();
  if (footer && footer.parentNode) {
    footer.parentNode.insertBefore(container, footer);
    return;
  }
  getFallbackInjectionPoint().appendChild(container);
}

// Build the feedback section's inner HTML from current state.
function renderFeedbackHTML(ratingStats, comments, myRating) {
  const count = comments.length;
  const visible = commentsExpanded ? comments : comments.slice(0, INITIAL_COMMENTS_SHOWN);
  const hasMore = count > INITIAL_COMMENTS_SHOWN;

  return `
    <div class="nutricanada-feedback-title">
      \u2b50 Community Feedback
    </div>

    <div class="nutricanada-rating-section">
      <div class="nutricanada-rating-stats">
        <div>
          <div class="nutricanada-rating-text">${ratingStats.average}</div>
          <div class="nutricanada-rating-count">${ratingStats.count} ${ratingStats.count === 1 ? 'rating' : 'ratings'}</div>
        </div>
        <div class="nutricanada-stars-display" id="nutricanada-rating-display">
          ${generateStarsDisplay(ratingStats.average)}
        </div>
      </div>
      <div id="nutricanada-rating-buttons">
        ${myRating !== null ? `
          <div class="nutricanada-my-rating">
            <span class="nutricanada-my-rating-check">\u2713</span>
            <span>
              <span class="nutricanada-my-rating-label">You rated this</span>
              <span class="nutricanada-my-rating-stars">${generateStarsDisplay(myRating)}</span>
            </span>
          </div>
        ` : `
          <button class="nutricanada-button" id="nutricanada-add-rating-btn">
            Rate this recipe
          </button>
        `}
      </div>
    </div>

    <div class="nutricanada-comments-section">
      <div class="nutricanada-comments-title">
        Comments <span class="nutricanada-comments-count">${count}</span>
      </div>
      <ul class="nutricanada-comments-list" id="nutricanada-comments-list">
        ${generateCommentsHTML(visible)}
      </ul>
      ${hasMore ? `
        <button class="nutricanada-show-more-btn" id="nutricanada-toggle-comments-btn">
          ${commentsExpanded ? 'Show less' : `View ${count - INITIAL_COMMENTS_SHOWN} more comments`}
        </button>
      ` : ''}
      <button class="nutricanada-add-comment-btn" id="nutricanada-add-comment-btn">
        \ud83d\udcac Add a comment...
      </button>
    </div>
  `;
}

// Inject the feedback section
async function injectFeedbackSection() {
  const container = document.createElement('div');
  container.id = 'nutricanada-feedback-root';
  container.className = 'nutricanada-feedback-container';
  container.innerHTML = `<div class="nutricanada-empty-state">Loading community feedback...</div>`;

  insertContainer(container);

  if (!document.getElementById('nutricanada-modal-root')) {
    const modalRoot = document.createElement('div');
    modalRoot.id = 'nutricanada-modal-root';
    document.body.appendChild(modalRoot);
  }

  await refreshFeedbackSection(window.location.href);
}

function generateStarsDisplay(rating) {
  const safeRating = Number(rating) || 0;
  const fullStars = Math.floor(safeRating);
  const hasHalf = safeRating % 1 >= 0.5;
  const emptyStars = 5 - fullStars - (hasHalf ? 1 : 0);

  let stars = '\u2605'.repeat(fullStars);
  if (hasHalf) stars += '\u00bd';
  stars += '\u2606'.repeat(emptyStars);

  return stars;
}

// Each comment: username, text, like button + count, reply button,
// an (initially hidden) inline reply form, and any existing replies.
function generateCommentsHTML(comments) {
  if (!comments || comments.length === 0) {
    return '<div class="nutricanada-empty-state">No comments yet. Be the first to share your thoughts!</div>';
  }

  return comments.map(comment => {
    const liked = likedThisSession.has(comment.id);
    const replies = comment.replies || [];
    const timeLabel = formatRelativeTime(comment.created_at);

    return `
      <li class="nutricanada-comment-item" id="comment-${comment.id}">
        ${avatarHTML(comment.username)}
        <div class="nutricanada-comment-main">
          <div class="nutricanada-comment-header">
            <span class="nutricanada-comment-user">${escapeHtml(comment.username)}</span>
            ${timeLabel ? `<span class="nutricanada-comment-time">${timeLabel}</span>` : ''}
          </div>
          <div class="nutricanada-comment-text">${escapeHtml(comment.text)}</div>
          <div class="nutricanada-comment-footer">
            <button
              class="nutricanada-like-btn${liked ? ' liked' : ''}"
              data-comment-id="${comment.id}"
              ${liked ? 'disabled' : ''}
            ><span class="nutricanada-heart-icon">${liked ? '\u2665' : '\u2661'}</span><span class="nutricanada-like-count">${comment.likes || 0}</span></button>
            <button class="nutricanada-reply-btn" data-comment-id="${comment.id}">Reply</button>
          </div>
          <div class="nutricanada-reply-form-slot" id="reply-slot-${comment.id}"></div>
          ${replies.length ? `
            <button class="nutricanada-replies-toggle" data-comment-id="${comment.id}">
              <span class="nutricanada-replies-toggle-line"></span>
              ${expandedReplies.has(comment.id)
                ? 'Hide replies'
                : `View ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
            </button>
            ${expandedReplies.has(comment.id) ? `
              <ul class="nutricanada-replies-list">
                ${replies.map(r => `
                  <li class="nutricanada-reply-item">
                    ${avatarHTML(r.username, { small: true })}
                    <div>
                      <div class="nutricanada-reply-user">${escapeHtml(r.username)}</div>
                      <div class="nutricanada-reply-text">${escapeHtml(r.text)}</div>
                    </div>
                  </li>
                `).join('')}
              </ul>
            ` : ''}
          ` : ''}
        </div>
      </li>
    `;
  }).join('');
}

function attachEventListeners(recipeUrl) {
  const addRatingBtn = document.getElementById('nutricanada-add-rating-btn');
  if (addRatingBtn) {
    addRatingBtn.addEventListener('click', () => showRatingModal(recipeUrl));
  }

  const addCommentBtn = document.getElementById('nutricanada-add-comment-btn');
  if (addCommentBtn) {
    addCommentBtn.addEventListener('click', () => showCommentModal(recipeUrl));
  }

  const toggleBtn = document.getElementById('nutricanada-toggle-comments-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', async () => {
      commentsExpanded = !commentsExpanded;
      await refreshFeedbackSection(recipeUrl);
    });
  }

  document.querySelectorAll('.nutricanada-like-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const commentId = e.currentTarget.dataset.commentId;
      if (likedThisSession.has(commentId)) return;
      try {
        likedThisSession.add(commentId);
        await RecipeStorage.likeComment(recipeUrl, commentId);
        await refreshFeedbackSection(recipeUrl);
      } catch (err) {
        likedThisSession.delete(commentId);
        alert(`Could not like comment: ${err.message}`);
      }
    });
  });

  document.querySelectorAll('.nutricanada-reply-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const commentId = e.currentTarget.dataset.commentId;
      toggleReplyForm(recipeUrl, commentId);
    });
  });

  document.querySelectorAll('.nutricanada-replies-toggle').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const commentId = e.currentTarget.dataset.commentId;
      if (expandedReplies.has(commentId)) {
        expandedReplies.delete(commentId);
      } else {
        expandedReplies.add(commentId);
      }
      await refreshFeedbackSection(recipeUrl);
    });
  });
}

// Toggles an inline reply textarea+button under a specific comment.
function toggleReplyForm(recipeUrl, commentId) {
  const slot = document.getElementById(`reply-slot-${commentId}`);
  if (!slot) return;

  if (slot.dataset.open === 'true') {
    slot.innerHTML = '';
    slot.dataset.open = 'false';
    return;
  }

  slot.dataset.open = 'true';
  slot.innerHTML = `
    <div class="nutricanada-reply-form">
      <textarea placeholder="Write a reply..." maxlength="500" id="reply-textarea-${commentId}"></textarea>
      <button class="nutricanada-button nutricanada-button-small" id="reply-submit-${commentId}">Post</button>
    </div>
  `;

  const textarea = document.getElementById(`reply-textarea-${commentId}`);
  textarea.focus();

  document.getElementById(`reply-submit-${commentId}`).addEventListener('click', async () => {
    const text = textarea.value.trim();
    if (!text) return;

    const username = await ensureUsername();
    if (!username) return;

    try {
      await RecipeStorage.replyToComment(recipeUrl, commentId, username, text);
      expandedReplies.add(commentId); // so the person can see their own new reply
      await refreshFeedbackSection(recipeUrl);
    } catch (err) {
      alert(`Could not submit reply: ${err.message}`);
    }
  });
}

// Show rating modal
function showRatingModal(recipeUrl) {
  let selectedRating = 0;

  const modalHtml = `
    <div class="nutricanada-modal-overlay" id="rating-modal-overlay">
      <div class="nutricanada-modal">
        <button class="nutricanada-modal-close" id="close-rating-modal">\u2715</button>
        <h2 class="nutricanada-modal-title">Rate This Recipe</h2>

        <div class="nutricanada-form-group">
          <div id="star-rating" style="font-size: 2rem; cursor: pointer;">
            ${[1, 2, 3, 4, 5].map(n => `<span class="nutricanada-star empty" data-rating="${n}">\u2606</span>`).join('')}
          </div>
          <div id="rating-selected" style="margin-top: 0.5rem; color: #666;">Select a rating</div>
        </div>

        <div class="nutricanada-modal-buttons">
          <button class="nutricanada-button nutricanada-button-secondary" id="cancel-rating">Cancel</button>
          <button class="nutricanada-button" id="submit-rating" disabled>Submit Rating</button>
        </div>
      </div>
    </div>
  `;

  const modalRoot = document.getElementById('nutricanada-modal-root');
  modalRoot.innerHTML = modalHtml;

  const stars = document.querySelectorAll('#star-rating .nutricanada-star');
  const ratingText = document.getElementById('rating-selected');
  const submitBtn = document.getElementById('submit-rating');

  stars.forEach(star => {
    star.addEventListener('click', (e) => {
      selectedRating = parseInt(e.target.dataset.rating);
      ratingText.textContent = `${selectedRating} Star${selectedRating !== 1 ? 's' : ''}`;
      submitBtn.disabled = false;

      stars.forEach(s => {
        if (parseInt(s.dataset.rating) <= selectedRating) {
          s.classList.add('filled');
          s.classList.remove('empty');
          s.textContent = '\u2605';
        } else {
          s.classList.remove('filled');
          s.classList.add('empty');
          s.textContent = '\u2606';
        }
      });
    });
  });

  submitBtn.addEventListener('click', async () => {
    if (selectedRating > 0) {
      try {
        await RecipeStorage.submitRating(recipeUrl, selectedRating);
        closeModal();
        await refreshFeedbackSection(recipeUrl);
      } catch (err) {
        alert(`Could not submit rating: ${err.message}`);
      }
    }
  });

  document.getElementById('cancel-rating').addEventListener('click', closeModal);
  document.getElementById('rating-modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'rating-modal-overlay') closeModal();
  });
  document.getElementById('close-rating-modal').addEventListener('click', closeModal);
}

// Ensures we have a display name, prompting for one (once) if needed.
// Returns the username, or null if the person cancelled.
function ensureUsername() {
  if (currentUsername) return Promise.resolve(currentUsername);

  return new Promise((resolve) => {
    const modalHtml = `
      <div class="nutricanada-modal-overlay" id="username-modal-overlay">
        <div class="nutricanada-modal">
          <button class="nutricanada-modal-close" id="close-username-modal">\u2715</button>
          <h2 class="nutricanada-modal-title">What's your name?</h2>
          <div class="nutricanada-form-group">
            <label class="nutricanada-form-label">Display name</label>
            <input
              class="nutricanada-form-input"
              id="username-input"
              placeholder="e.g. Jane"
              maxlength="50"
            />
            <div class="nutricanada-username-hint">
              Shown next to comments and replies you post. No account or password needed.
            </div>
          </div>
          <div class="nutricanada-modal-buttons">
            <button class="nutricanada-button nutricanada-button-secondary" id="cancel-username">Cancel</button>
            <button class="nutricanada-button" id="submit-username">Continue</button>
          </div>
        </div>
      </div>
    `;

    const modalRoot = document.getElementById('nutricanada-modal-root');
    modalRoot.innerHTML = modalHtml;

    const input = document.getElementById('username-input');
    input.focus();

    const finish = async (name) => {
      if (name) {
        currentUsername = name;
        await RecipeStorage.setUsername(name);
      }
      closeModal();
      resolve(name || null);
    };

    document.getElementById('submit-username').addEventListener('click', () => {
      finish(input.value.trim());
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(input.value.trim());
    });
    document.getElementById('cancel-username').addEventListener('click', () => finish(null));
    document.getElementById('close-username-modal').addEventListener('click', () => finish(null));
    document.getElementById('username-modal-overlay').addEventListener('click', (e) => {
      if (e.target.id === 'username-modal-overlay') finish(null);
    });
  });
}

// Show comment modal
async function showCommentModal(recipeUrl) {
  const username = await ensureUsername();
  if (!username) return;

  const modalHtml = `
    <div class="nutricanada-modal-overlay" id="comment-modal-overlay">
      <div class="nutricanada-modal">
        <button class="nutricanada-modal-close" id="close-comment-modal">\u2715</button>
        <h2 class="nutricanada-modal-title">Share Your Thoughts</h2>

        <div class="nutricanada-form-group">
          <label class="nutricanada-form-label">Your Comment</label>
          <textarea
            class="nutricanada-form-textarea"
            id="comment-textarea"
            placeholder="Tell us what you think about this recipe..."
            maxlength="500"
          ></textarea>
          <div style="font-size: 0.85rem; color: #999; margin-top: 0.5rem;">
            <span id="char-count">0</span>/500
          </div>
        </div>

        <div class="nutricanada-modal-buttons">
          <button class="nutricanada-button nutricanada-button-secondary" id="cancel-comment">Cancel</button>
          <button class="nutricanada-button" id="submit-comment">Submit Comment</button>
        </div>
      </div>
    </div>
  `;

  const modalRoot = document.getElementById('nutricanada-modal-root');
  modalRoot.innerHTML = modalHtml;

  const textarea = document.getElementById('comment-textarea');
  const charCount = document.getElementById('char-count');

  textarea.addEventListener('input', (e) => {
    charCount.textContent = e.target.value.length;
  });

  textarea.focus();

  document.getElementById('submit-comment').addEventListener('click', async () => {
    const comment = textarea.value.trim();
    if (comment) {
      try {
        await RecipeStorage.addComment(recipeUrl, username, comment);
        closeModal();
        commentsExpanded = true; // so the person can see their own new comment
        await refreshFeedbackSection(recipeUrl);
      } catch (err) {
        alert(`Could not submit comment: ${err.message}`);
      }
    }
  });

  document.getElementById('cancel-comment').addEventListener('click', closeModal);
  document.getElementById('comment-modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'comment-modal-overlay') closeModal();
  });
  document.getElementById('close-comment-modal').addEventListener('click', closeModal);
}

function closeModal() {
  const modalRoot = document.getElementById('nutricanada-modal-root');
  if (modalRoot) {
    modalRoot.innerHTML = '';
  }
}

// Refresh feedback section - pulls fresh stats + comments from the backend.
async function refreshFeedbackSection(recipeUrl) {
  const container = document.getElementById('nutricanada-feedback-root');
  if (!container) return;

  try {
    const [ratingStats, comments, myRating] = await Promise.all([
      RecipeStorage.getRatingStats(recipeUrl),
      RecipeStorage.getComments(recipeUrl),
      RecipeStorage.getMyRating(recipeUrl)
    ]);

    container.innerHTML = renderFeedbackHTML(ratingStats, comments, myRating);
    attachEventListeners(recipeUrl);
  } catch (err) {
    container.innerHTML = `
      <div class="nutricanada-feedback-title">\u2b50 Community Feedback</div>
      <div class="nutricanada-empty-state">Unable to load reviews. Please try again later.</div>
    `;
  }
}

function escapeHtml(text) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}

// Initialize on page load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeExtension);
} else {
  initializeExtension();
}

// ============================================================
// Test hook - CommonJS export for the Jest suite (tests/).
// No-op in the real browser content-script context (module is undefined
// there); only active under Node/Jest.
// ============================================================
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    avatarColor, initials, formatRelativeTime, avatarHTML, escapeHtml,
    isRecipePage, generateStarsDisplay, generateCommentsHTML, renderFeedbackHTML
  };
}
