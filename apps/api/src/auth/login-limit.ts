import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const ATTEMPTS = 5;
const WINDOW = 15 * 60_000; // milliseconds, from the first wrong password
const MAX_EMAILS = 10_000; // made-up emails must not fill the memory

/**
 * Stops password guessing: after 5 wrong passwords an email has to wait.
 * It counts per email, not per address, because every request arrives through the web app.
 * Kept in memory, so a restart clears it and each API process counts for itself.
 */
@Injectable()
export class LoginLimit {
  private readonly emails = new Map<string, { count: number; ends: number }>();

  /** Counts an attempt before the password is checked, so attempts at the same moment count too. */
  take(email: string): void {
    const now = Date.now();
    let entry = this.emails.get(email);
    if (!entry || entry.ends <= now) {
      this.emails.delete(email); // so that a new entry goes to the end
      entry = { count: 0, ends: now + WINDOW };
      if (this.emails.size >= MAX_EMAILS) this.emails.delete(this.emails.keys().next().value!); // the oldest
      this.emails.set(email, entry);
    }
    if (entry.count >= ATTEMPTS) {
      const minutes = Math.ceil((entry.ends - now) / 60_000);
      throw new HttpException(
        `Too many sign-in attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    entry.count++;
  }

  clear(email: string): void {
    this.emails.delete(email);
  }
}
