import { useState, type ComponentPropsWithoutRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FiEye, FiEyeOff } from 'react-icons/fi';

type PasswordProps = Omit<ComponentPropsWithoutRef<'input'>, 'type'>;

export default function PasswordInput(props: PasswordProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const label = t(visible ? 'interface.hidePassword' : 'interface.showPassword');

  return <div className="cluster-password-field" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setVisible(false);
  }}>
    <input {...props} type={visible ? 'text' : 'password'} />
    <button type="button" className="cluster-password-toggle" aria-label={label} title={label}
      disabled={props.disabled}
      onClick={() => setVisible(value => !value)}>
      {visible ? <FiEyeOff aria-hidden /> : <FiEye aria-hidden />}
    </button>
  </div>;
}
