package node

import (
	"fmt"
	"io"
	"os/exec"
	"syscall"
	"time"
)

type cappedOutput struct {
	data     []byte
	limit    int
	exceeded bool
}

func (b *cappedOutput) Write(p []byte) (int, error) {
	n := len(p)
	left := b.limit - len(b.data)
	if len(p) > left {
		b.exceeded = true
		p = p[:left]
	}
	b.data = append(b.data, p...)
	return n, nil
}
func boundedOutput(cmd *exec.Cmd) ([]byte, error) {
	if cmd.Cancel != nil && cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	}
	out := &cappedOutput{limit: 16 << 20}
	stderr := &cappedOutput{limit: 64 << 10}
	cmd.Stdout = out
	if cmd.Stderr != nil {
		cmd.Stderr = io.MultiWriter(stderr, cmd.Stderr)
	} else {
		cmd.Stderr = stderr
	}
	if cmd.WaitDelay == 0 {
		cmd.WaitDelay = time.Second
	}
	err := cmd.Start()
	if err == nil {
		reapStarted(cmd)
		err = cmd.Wait()
	}
	if exit, ok := err.(*exec.ExitError); ok {
		exit.Stderr = stderr.data
	}
	if err == nil && out.exceeded {
		err = fmt.Errorf("command output exceeds 16 MiB")
	}
	return out.data, err
}

func (b *cappedOutput) String() string { return string(b.data) }
func boundedCombinedOutput(cmd *exec.Cmd) ([]byte, error) {
	stderr := &cappedOutput{limit: 64 << 10}
	cmd.Stderr = stderr
	out, err := boundedOutput(cmd)
	return append(out, stderr.data...), err
}
