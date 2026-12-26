# 10. Locations

2026-12-26. **Built.** Chosen by the owner: a pin, sent from inside a chat, that opens in Google Maps.

Not to be confused with where a photo was taken ([decision 6](0006-voice-and-media.md#where-a-photo-was-taken)).

## What it does

- The pin beside the text box finds where you are, says how exact that is, and sends it. The button goes away once there's text in the box.
- A location is a card that opens Google Maps: the app on a phone that has it, otherwise the website.
- A live location from Element moves along while you look at it, and says until when it goes on.

## No picture of a map

Whoever draws the map learns of every place somebody looks at, together with their address on the internet, in a chat that is otherwise encrypted. The Content-Security-Policy would block such pictures too. With a link, Google learns of a place only when someone opens it. What a phone or browser asks to find out where it is, is up to them, and may be Google too.

Not chosen: map pictures from a company, or from a server of ours, which would have to hold a map of the world.

## What goes out

A Matrix `m.location` message with a `geo:` address, which is in the specification. Element's additions for telling "where I am" from "a place I mean" (MSC3488) are still a proposal, and the engine has no way to set them and doesn't pass them on. So a card says "Location" and not whose. Words from the sender stand below that, in quotation marks.

Coordinates are rounded to five digits, about a metre.

## No live sharing from achat

On every phone, browsers give a web app its location only while it's on the screen ([Geolocation, 6.5](https://www.w3.org/TR/geolocation/)). So achat forgets where you were whenever it's hidden, and looks again. A live location that stops when the phone goes into a pocket is worse than none, because others can't tell it from someone standing still.

Google Maps can share live, but no way was found for another app to start that. Sharing its link into achat needs achat to be offered in Android's share menu, which is a separate piece of work.

## To check on real phones

- The question for permission, from the home screen app as well, and how soon and how exact the first answer is.
- That the card opens the Google Maps app, and that a location sent from achat shows in Element on both phones.
- A live location from Element X.
