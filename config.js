/*
 * config.js — everything personal lives here. Edit this file, nothing else.
 *
 *  {recipient} and {sender} inside any text are replaced with the names below.
 *  Photos: put your 5 pictures in the photos/ folder as photo1.jpg … photo5.jpg.
 *  A missing photo is drawn as a festive placeholder, so the page never breaks.
 *
 *  To keep your real names and captions private, copy this file to config.local.js
 *  and edit that copy instead: it is in .gitignore, and when it exists it is used
 *  in place of these settings.
 */
window.TREE_CONFIG = {
  recipient: 'Someone',
  sender: 'Me',

  title: 'Merry Christmas, {recipient}',
  subtitle: 'A little tree I made for you',

  letter: {
    greeting: 'Dear {recipient},',
    paragraphs: [
      'Thank you for everything. For always being there, and for all the kindness you give every day.',
      'I’m so lucky to have you. Merry Christmas!',
    ],
    closing: 'Love always,',
    signature: '{sender}',
  },

  photos: [
    { src: 'photos/photo1.jpg', caption: 'A favourite day' },
    { src: 'photos/photo2.jpg', caption: 'A favourite day' },
    { src: 'photos/photo3.jpg', caption: 'A favourite day' },
    { src: 'photos/photo4.jpg', caption: 'A favourite day' },
    { src: 'photos/photo5.jpg', caption: 'A favourite day' },
  ],

  music: true,        // soft chime music (the mute button still works)
  musicVolume: 0.5,   // 0 – 1
};
