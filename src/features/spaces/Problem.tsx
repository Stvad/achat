/** Scrolled to, because the button that failed can be far down a long list. */
export const Problem = ({text}: {text: string}) => text && <p ref={shown => shown?.scrollIntoView({block: 'center'})} className="error pad" role="alert">{text}</p>
