function autoResponder() {
  // Prevents overlapping executions (e.g. a large backlog after reactivation
  // taking longer than the 1-minute trigger interval) from double-sending —
  // the per-address cache check below only protects a single execution.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;

  try {
    autoResponder_run_();
  } finally {
    lock.releaseLock();
  }
}

function autoResponder_run_() {
  var searchQuery = 'subject:(Leonard (interest OR interested) (Victory OR 900)) is:unread';
  var threads = GmailApp.search(searchQuery);
  var jodyEmail = "Jody@greenpropertymgt.com";
  var tourLink = "https://selftours.butterflymx.com/victory-on-leonard";
  var websiteLink = "https://www.victoryonleonard.com";
  var jodyTourLink = "https://greenproperty11.appfolio.com/listings/showings/new?listable_uid=8b49a2d3-2184-444f-852e-580551dcc0e6&source=Website";
  var senderName = "Victory Leasing Team";
  
  // Initialize Cache
  var cache = CacheService.getScriptCache();

  for (var i = 0; i < threads.length; i++) {
    var messages = threads[i].getMessages();

    for (var j = 0; j < messages.length; j++) {
      var message = messages[j];
      if (!message.isUnread()) continue;

      var prospectEmail = message.getReplyTo();
      var fromHeader = message.getFrom();
      var name = fromHeader.split("<")[0].trim();
      var firstName = name.split(" ")[0];

      if (!firstName || firstName.includes("@") || firstName === "") {
        firstName = "there";
      }

      var subject = "Victory on Leonard: schedule your tour";
      var htmlBody = `
        Hi ${firstName},<br><br>
        Thanks for your interest in Victory on Leonard. We have studios, one-bedrooms and two-bedrooms available.<br><br>
        See prices, specials and open units, and book a self-guided tour any time:<br>
        <a href="${websiteLink}">${websiteLink}</a><br><br>
        <strong><a href="${tourLink}">TOUR VICTORY ON LEONARD</a></strong><br><br>
        Rather have me show you around? Just reply to this email and I'll set it up.<br><br>
        To qualify, we look for income of 3 times the monthly rent, a credit score of 625 or higher, no prior evictions, and a clean rental and background history.<br><br>
        900 Leonard St NW, Grand Rapids, MI 49504<br><br>
        Jody<br>
        Green Property Management
      `;

      // Check Cooldown Cache (15 minutes = 900 seconds)
      var cachedFlag = cache.get(prospectEmail);

      if (!cachedFlag) {
        GmailApp.sendEmail(prospectEmail, subject, "", {
          htmlBody: htmlBody,
          name: senderName,
          replyTo: jodyEmail
        });

        // Set the flag for 15 minutes
        cache.put(prospectEmail, "sent", 900);
      }

      // Mark this specific message as read so we don't process it again
      message.markRead();
    }

    // Only archive once every message in the thread has been handled —
    // if something got threaded in that isn't actually a lead reply, leave
    // the thread in the inbox instead of archiving an unread message away.
    if (!threads[i].isUnread()) {
      threads[i].moveToArchive();
    }
  }
}