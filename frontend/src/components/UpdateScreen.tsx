import { useEffect, useRef, type ReactNode } from 'react';
import { useBackClose } from '$lib/react/useBackClose';

interface Props {
	title: string;
	/** Escape and going back on Android */
	onBack: () => void;
	children: ReactNode;
}

/** Covers everything while the app is being updated, or has to be. What is stored on the device stays there. */
export function UpdateScreen({ title, onBack, children }: Props) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const element = dialog.current!;
		element.showModal();
		return () => element.close();
	}, []);
	useBackClose(true, onBack);

	return (
		<dialog
			ref={dialog}
			// Chrome lets a page object to Escape only once, the second time the dialog closes all the same
			onCancel={(event) => event.preventDefault()}
			onClose={({ currentTarget }) => currentTarget.isConnected && !currentTarget.open && currentTarget.showModal()}
			aria-labelledby="update-title"
			className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col items-center justify-center gap-4 overflow-y-auto bg-[#070a1c] p-6 text-center text-white open:flex"
		>
			<img src="/icon-192.png" alt="" width="72" height="72" className="rounded-[19px]" />
			<h1 id="update-title" className="mt-2 max-w-sm text-2xl font-bold text-balance">{title}</h1>
			{children}
		</dialog>
	);
}
