import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

class Boundary extends React.Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <main className="closed"><h1>Something went wrong</h1>
        <p>{String(this.state.err.message || this.state.err)}</p>
        <button className="primary" onClick={() => this.setState({ err: null })}>Try again</button></main>
    );
  }
}
createRoot(document.getElementById('root')).render(<Boundary><App /></Boundary>);
